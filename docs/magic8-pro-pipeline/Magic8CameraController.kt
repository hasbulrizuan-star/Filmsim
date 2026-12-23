package com.filmsimpocket.magic8

import android.content.Context
import android.graphics.ImageFormat
import android.hardware.camera2.*
import android.hardware.camera2.params.OutputConfiguration
import android.hardware.camera2.params.SessionConfiguration
import android.hardware.camera2.params.StreamConfigurationMap
import android.os.Build
import android.os.Handler
import android.os.HandlerThread
import android.util.Log
import android.util.Size
import android.view.Surface
import androidx.camera.core.CameraSelector
import androidx.camera.extensions.ExtensionMode
import androidx.camera.extensions.ExtensionsManager
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.core.content.ContextCompat
import androidx.lifecycle.LifecycleOwner
import java.util.concurrent.Executors

/**
 * Pipeline mode toggle:
 * - CUSTOM_RAW_PIPELINE: Camera2 + C++ NDK AImageReader(RAW_SENSOR) + Vulkan 1.3 FP16 + QNN HTP
 * - STOCK_EXTENSION: CameraX Extensions (NIGHT / HDR / BOKEH) provided by MagicOS vendor HAL
 */
enum class PipelineMode { CUSTOM_RAW_PIPELINE, STOCK_EXTENSION }

data class Magic8LensProfile(
    val label: String,              // "0.5x UW", "1x Main", "3.7x Tele"
    val logicalId: String,
    val physicalId: String?,        // null if MagicOS hides physical ID and relies on zoom ratio
    val zoomRatio: Float,           // 0.5f / 1.0f / 3.7f fallback when physicalId == null
    val focal35mmEq: Int,           // 12 / 23 / 85
    val rawSize: Size?,
    val maxResRawSize: Size?,
    val supportsMaxRes: Boolean,
    val supportsOisMetadata: Boolean
)

class Magic8CameraController(
    private val context: Context,
    private val onLensChanged: (Magic8LensProfile) -> Unit,
    private val onError: (String) -> Unit
) {
    companion object {
        private const val TAG = "Magic8CamCtrl"
    }

    private val camManager = context.getSystemService(Context.CAMERA_SERVICE) as CameraManager
    private val camThread = HandlerThread("Magic8-Cam2-RT", android.os.Process.THREAD_PRIORITY_MORE_FAVORABLE).apply { start() }
    private val camHandler = Handler(camThread.looper)
    private val sessionExec = Executors.newSingleThreadExecutor()

    private var cameraDevice: CameraDevice? = null
    private var captureSession: CameraCaptureSession? = null
    private var activeLens: Magic8LensProfile? = null
    private var pipelineMode: PipelineMode = PipelineMode.CUSTOM_RAW_PIPELINE

    var discoveredLenses: List<Magic8LensProfile> = emptyList()
        private set

    var supportedExtensions: Set<Int> = emptySet()
        private set

    /**
     * Step 1: Dynamically enumerate logical & physical Camera2 IDs and probe RAW_SENSOR sizes.
     * Falls back gracefully to zoomRatio steering if MagicOS hides physical camera IDs.
     */
    fun probeHardware(lifecycleOwner: LifecycleOwner, onReady: () -> Unit) {
        val lenses = mutableListOf<Magic8LensProfile>()
        try {
            for (id in camManager.cameraIdList) {
                val cc = camManager.getCameraCharacteristics(id)
                if (cc.get(CameraCharacteristics.LENS_FACING) != CameraCharacteristics.LENS_FACING_BACK) continue

                val physIds = if (Build.VERSION.SDK_INT >= 28) cc.physicalCameraIds else emptySet()
                val rawMap = cc.get(CameraCharacteristics.SCALER_STREAM_CONFIGURATION_MAP)
                val maxMap = probeMaxResMap(cc)

                if (physIds.isNotEmpty()) {
                    for (pid in physIds) {
                        val pcc = runCatching { camManager.getCameraCharacteristics(pid) }.getOrNull() ?: continue
                        val eqMm = estimate35mmEquiv(pcc)
                        val pMap = pcc.get(CameraCharacteristics.SCALER_STREAM_CONFIGURATION_MAP)
                        val pMaxMap = probeMaxResMap(pcc)
                        val rawSize = largestSize(pMap, ImageFormat.RAW_SENSOR)
                        val maxRaw = largestSize(pMaxMap, ImageFormat.RAW_SENSOR)
                        val oisAvail = (pcc.get(CameraCharacteristics.STATISTICS_INFO_AVAILABLE_OIS_DATA_MODES) ?: intArrayOf())
                            .contains(CameraMetadata.STATISTICS_OIS_DATA_MODE_ON)

                        lenses += Magic8LensProfile(
                            label = labelForEqMm(eqMm),
                            logicalId = id,
                            physicalId = pid,
                            zoomRatio = 1.0f,
                            focal35mmEq = eqMm,
                            rawSize = rawSize,
                            maxResRawSize = maxRaw,
                            supportsMaxRes = maxRaw != null,
                            supportsOisMetadata = oisAvail
                        )
                    }
                } else {
                    // Fallback: MagicOS hides physical IDs behind the logical multi-cam
                    val rawSize = largestSize(rawMap, ImageFormat.RAW_SENSOR)
                    val maxRaw = largestSize(maxMap, ImageFormat.RAW_SENSOR)
                    val oisAvail = (cc.get(CameraCharacteristics.STATISTICS_INFO_AVAILABLE_OIS_DATA_MODES) ?: intArrayOf())
                        .contains(CameraMetadata.STATISTICS_OIS_DATA_MODE_ON)
                    listOf(
                        Triple("0.5x UW", 0.5f, 12),
                        Triple("1x Main", 1.0f, 23),
                        Triple("3.7x Tele", 3.7f, 85)
                    ).forEach { (lbl, z, mm) ->
                        lenses += Magic8LensProfile(
                            label = lbl,
                            logicalId = id,
                            physicalId = null,
                            zoomRatio = z,
                            focal35mmEq = mm,
                            rawSize = rawSize,
                            maxResRawSize = maxRaw,
                            supportsMaxRes = maxRaw != null,
                            supportsOisMetadata = oisAvail
                        )
                    }
                }
                if (lenses.isNotEmpty()) break
            }
            discoveredLenses = lenses.sortedBy { it.focal35mmEq }
        } catch (e: Exception) {
            Log.e(TAG, "Hardware probe failed", e)
            onError("Camera2 probe failed: ${e.message}")
        }

        // Probe CameraX Extensions (NIGHT, HDR, BOKEH) upfront
        val providerFuture = ProcessCameraProvider.getInstance(context)
        providerFuture.addListener({
            val provider = providerFuture.get()
            val extFuture = ExtensionsManager.getInstanceAsync(context, provider)
            extFuture.addListener({
                val mgr = extFuture.get()
                val selector = CameraSelector.DEFAULT_BACK_CAMERA
                val modes = listOf(ExtensionMode.NIGHT, ExtensionMode.HDR, ExtensionMode.BOKEH)
                supportedExtensions = modes.filter { mgr.isExtensionAvailable(selector, it) }.toSet()
                Log.i(TAG, "Magic8 Extensions available: $supportedExtensions | Lenses: $discoveredLenses")
                onReady()
            }, ContextCompat.getMainExecutor(context))
        }, ContextCompat.getMainExecutor(context))
    }

    /**
     * Step 2: Open logical camera and bind native C++ AImageReader(RAW_SENSOR) surface
     * alongside preview Surface using physical camera routing when exposed.
     */
    fun openCustomRawPipeline(
        lens: Magic8LensProfile,
        previewSurface: Surface,
        ndkRawSurface: Surface,
        useUnbinnedIfAvailable: Boolean = false
    ) {
        pipelineMode = PipelineMode.CUSTOM_RAW_PIPELINE
        activeLens = lens
        closeCamera2()

        try {
            camManager.openCamera(lens.logicalId, object : CameraDevice.StateCallback() {
                override fun onOpened(camera: CameraDevice) {
                    cameraDevice = camera
                    createTripleLensSession(camera, lens, previewSurface, ndkRawSurface, useUnbinnedIfAvailable)
                }

                override fun onDisconnected(camera: CameraDevice) {
                    camera.close()
                    cameraDevice = null
                }

                override fun onError(camera: CameraDevice, error: Int) {
                    camera.close()
                    cameraDevice = null
                    onError("CameraDevice error code=$error")
                }
            }, camHandler)
        } catch (e: SecurityException) {
            onError("Missing CAMERA permission")
        }
    }

    private fun createTripleLensSession(
        camera: CameraDevice,
        lens: Magic8LensProfile,
        previewSurface: Surface,
        ndkRawSurface: Surface,
        useUnbinned: Boolean
    ) {
        val prevCfg = OutputConfiguration(previewSurface)
        val rawCfg = OutputConfiguration(ndkRawSurface)
        if (Build.VERSION.SDK_INT >= 28 && lens.physicalId != null) {
            prevCfg.setPhysicalCameraId(lens.physicalId)
            rawCfg.setPhysicalCameraId(lens.physicalId)
        }
        val sessionCfg = SessionConfiguration(
            SessionConfiguration.SESSION_REGULAR,
            listOf(prevCfg, rawCfg),
            sessionExec,
            object : CameraCaptureSession.StateCallback() {
                override fun onConfigured(session: CameraCaptureSession) {
                    captureSession = session
                    startZslRepeating(camera, session, lens, previewSurface, ndkRawSurface, useUnbinned)
                    onLensChanged(lens)
                }

                override fun onConfigureFailed(session: CameraCaptureSession) {
                    onError("Session configure failed for ${lens.label}")
                }
            }
        )
        camera.createCaptureSession(sessionCfg)
    }

    private fun startZslRepeating(
        camera: CameraDevice,
        session: CameraCaptureSession,
        lens: Magic8LensProfile,
        previewSurface: Surface,
        ndkRawSurface: Surface,
        useUnbinned: Boolean
    ) {
        val req = camera.createCaptureRequest(CameraDevice.TEMPLATE_ZERO_SHUTTER_LAG).apply {
            addTarget(previewSurface)
            addTarget(ndkRawSurface)
            set(CaptureRequest.CONTROL_AF_MODE, CaptureRequest.CONTROL_AF_MODE_CONTINUOUS_PICTURE)
            set(CaptureRequest.NOISE_REDUCTION_MODE, CaptureRequest.NOISE_REDUCTION_MODE_OFF)
            set(CaptureRequest.EDGE_MODE, CaptureRequest.EDGE_MODE_OFF)
            set(CaptureRequest.STATISTICS_LENS_SHADING_MAP_MODE, CaptureRequest.STATISTICS_LENS_SHADING_MAP_MODE_ON)
            if (lens.supportsOisMetadata) {
                set(CaptureRequest.STATISTICS_OIS_DATA_MODE, CaptureRequest.STATISTICS_OIS_DATA_MODE_ON)
                set(CaptureRequest.LENS_OPTICAL_STABILIZATION_MODE, CaptureRequest.LENS_OPTICAL_STABILIZATION_MODE_ON)
            }
            if (lens.physicalId == null && Build.VERSION.SDK_INT >= 30) {
                set(CaptureRequest.CONTROL_ZOOM_RATIO, lens.zoomRatio)
            }
            if (useUnbinned && lens.supportsMaxRes && Build.VERSION.SDK_INT >= 31) {
                set(CaptureRequest.SENSOR_PIXEL_MODE, CameraMetadata.SENSOR_PIXEL_MODE_MAXIMUM_RESOLUTION)
            }
        }
        session.setRepeatingRequest(req.build(), object : CameraCaptureSession.CaptureCallback() {
            override fun onCaptureCompleted(
                s: CameraCaptureSession,
                request: CaptureRequest,
                result: TotalCaptureResult
            ) {
                val ts = result.get(CaptureResult.SENSOR_TIMESTAMP) ?: return
                val iso = result.get(CaptureResult.SENSOR_SENSITIVITY) ?: 100
                val expNs = result.get(CaptureResult.SENSOR_EXPOSURE_TIME) ?: 0L
                val oisSamples = result.get(CaptureResult.STATISTICS_OIS_SAMPLES)
                val oisX = oisSamples?.lastOrNull()?.xshift ?: 0f
                val oisY = oisSamples?.lastOrNull()?.yshift ?: 0f
                nativePushFrameMetadata(ts, iso, expNs, oisX, oisY, lens.focal35mmEq)
            }
        }, camHandler)
    }

    /**
     * Step 3: Toggle seamlessly to Stock CameraX Extension (NIGHT / HDR / BOKEH).
     * Releases Camera2 first so vendor HAL never hits concurrency lock.
     */
    fun switchToStockExtension(
        lifecycleOwner: LifecycleOwner,
        extensionMode: Int,
        onSelectorReady: (CameraSelector) -> Unit
    ) {
        closeCamera2()
        pipelineMode = PipelineMode.STOCK_EXTENSION
        val providerFuture = ProcessCameraProvider.getInstance(context)
        providerFuture.addListener({
            val provider = providerFuture.get()
            val extFuture = ExtensionsManager.getInstanceAsync(context, provider)
            extFuture.addListener({
                val mgr = extFuture.get()
                val base = CameraSelector.DEFAULT_BACK_CAMERA
                if (mgr.isExtensionAvailable(base, extensionMode)) {
                    onSelectorReady(mgr.getExtensionEnabledCameraSelector(base, extensionMode))
                } else {
                    onError("Extension mode=$extensionMode unavailable on Magic8 Pro")
                }
            }, ContextCompat.getMainExecutor(context))
        }, ContextCompat.getMainExecutor(context))
    }

    fun closeCamera2() {
        runCatching { captureSession?.close() }
        runCatching { cameraDevice?.close() }
        captureSession = null
        cameraDevice = null
    }

    fun release() {
        closeCamera2()
        sessionExec.shutdown()
        camThread.quitSafely()
    }

    private fun probeMaxResMap(cc: CameraCharacteristics): StreamConfigurationMap? {
        if (Build.VERSION.SDK_INT < 31) return null
        val caps = cc.get(CameraCharacteristics.REQUEST_AVAILABLE_CAPABILITIES) ?: return null
        if (!caps.contains(CameraMetadata.REQUEST_AVAILABLE_CAPABILITIES_ULTRA_HIGH_RESOLUTION_SENSOR)) return null
        return cc.get(CameraCharacteristics.SCALER_STREAM_CONFIGURATION_MAP_MAXIMUM_RESOLUTION)
    }

    private fun largestSize(map: StreamConfigurationMap?, format: Int): Size? {
        return map?.getOutputSizes(format)?.maxByOrNull { it.width.toLong() * it.height.toLong() }
    }

    private fun estimate35mmEquiv(cc: CameraCharacteristics): Int {
        val fl = cc.get(CameraCharacteristics.LENS_INFO_AVAILABLE_FOCAL_LENGTHS)?.firstOrNull() ?: return 23
        val phys = cc.get(CameraCharacteristics.SENSOR_INFO_PHYSICAL_SIZE) ?: return 23
        val diag = kotlin.math.hypot(phys.width.toDouble(), phys.height.toDouble())
        return if (diag > 0.1) ((fl * 43.2666) / diag).toInt().coerceIn(10, 140) else 23
    }

    private fun labelForEqMm(eqMm: Int): String = when {
        eqMm <= 16 -> "0.5x UW (${eqMm}mm)"
        eqMm <= 36 -> "1x Main (${eqMm}mm)"
        else -> "3.7x Tele (${eqMm}mm)"
    }

    private external fun nativePushFrameMetadata(
        timestampNs: Long,
        iso: Int,
        exposureNs: Long,
        oisShiftX: Float,
        oisShiftY: Float,
        focal35mmEq: Int
    )
}
