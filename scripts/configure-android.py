import os, textwrap

manifest_path = "android/app/src/main/AndroidManifest.xml"
with open(manifest_path, "r", encoding="utf-8") as f:
    xml = f.read()

if "android:largeHeap=" not in xml:
    xml = xml.replace("<application", '<application android:largeHeap="true"', 1)
if "android:requestLegacyExternalStorage=" not in xml:
    xml = xml.replace("<application", '<application android:requestLegacyExternalStorage="true"', 1)
if "android:usesCleartextTraffic=" not in xml:
    xml = xml.replace("<application", '<application android:usesCleartextTraffic="true"', 1)

perms = [
    '<uses-permission android:name="android.permission.INTERNET" />',
    '<uses-permission android:name="android.permission.CAMERA" />',
    '<uses-permission android:name="android.permission.FLASHLIGHT" />',
    '<uses-permission android:name="android.permission.READ_MEDIA_IMAGES" />',
    '<uses-permission android:name="android.permission.READ_EXTERNAL_STORAGE" android:maxSdkVersion="32" />',
    '<uses-permission android:name="android.permission.WRITE_EXTERNAL_STORAGE" android:maxSdkVersion="29" />',
    '<uses-permission android:name="android.permission.FOREGROUND_SERVICE" />',
    '<uses-permission android:name="android.permission.FOREGROUND_SERVICE_DATA_SYNC" />',
    '<uses-permission android:name="android.permission.FOREGROUND_SERVICE_CONNECTED_DEVICE" />',
    '<uses-permission android:name="android.permission.POST_NOTIFICATIONS" />',
    '<uses-permission android:name="android.permission.WAKE_LOCK" />',
    '<uses-permission android:name="android.permission.ACCESS_WIFI_STATE" />',
    '<uses-permission android:name="android.permission.CHANGE_WIFI_STATE" />',
    '<uses-permission android:name="android.permission.CHANGE_WIFI_MULTICAST_STATE" />',
    '<uses-permission android:name="android.permission.ACCESS_NETWORK_STATE" />',
    '<uses-feature android:name="android.hardware.camera" android:required="false" />',
    '<uses-feature android:name="android.hardware.camera.flash" android:required="false" />',
    '<uses-feature android:name="android.hardware.camera.autofocus" android:required="false" />',
    '<uses-feature android:name="android.hardware.usb.host" android:required="false" />',
]
missing = [p for p in perms if p not in xml]
if missing:
    xml = xml.replace("</manifest>", "\n    " + "\n    ".join(missing) + "\n</manifest>")

if "ProcessingService" not in xml:
    service_block = """        <service
  android:name=".ProcessingService"
  android:exported="false"
  android:foregroundServiceType="dataSync" />"""
    xml = xml.replace("</application>", "\n" + service_block + "\n    </application>")

if "SonyImportService" not in xml:
    sony_service_block = """        <service
  android:name=".SonyImportService"
  android:exported="false"
  android:foregroundServiceType="dataSync|connectedDevice" />"""
    xml = xml.replace("</application>", "\n" + sony_service_block + "\n    </application>")

if "android.intent.action.VIEW" not in xml and "<queries>" not in xml:
    queries_block = """    <queries>
        <intent>
            <action android:name="android.intent.action.VIEW" />
            <data android:mimeType="image/*" />
        </intent>
    </queries>"""
    xml = xml.replace("</manifest>", "\n" + queries_block + "\n</manifest>")

with open(manifest_path, "w", encoding="utf-8") as f:
    f.write(xml)

main_activity_path = "android/app/src/main/java/com/filmsimpocket/app/MainActivity.java"
os.makedirs(os.path.dirname(main_activity_path), exist_ok=True)
java_code = textwrap.dedent("""\
    package com.filmsimpocket.app;

    import android.Manifest;
    import android.app.Activity;
    import android.app.ActivityManager;
    import android.content.ContentResolver;
    import android.content.ContentValues;
    import android.content.Context;
    import android.content.Intent;
    import android.content.pm.PackageManager;
    import android.content.pm.ResolveInfo;
    import android.graphics.Bitmap;
    import android.graphics.BitmapFactory;
    import android.graphics.BitmapRegionDecoder;
    import android.graphics.Color;
    import android.graphics.ColorMatrix;
    import android.graphics.ColorMatrixColorFilter;
    import android.graphics.ImageFormat;
    import android.graphics.Matrix;
    import android.graphics.Paint;
    import android.graphics.Rect;
    import android.graphics.RectF;
    import android.graphics.SurfaceTexture;
    import android.graphics.YuvImage;
    import android.hardware.Sensor;
    import android.hardware.SensorEvent;
    import android.hardware.SensorEventListener;
    import android.hardware.SensorManager;
    import android.hardware.camera2.CameraCaptureSession;
    import android.hardware.camera2.CaptureFailure;
    import android.hardware.camera2.CameraCharacteristics;
    import android.hardware.camera2.CameraDevice;
    import android.hardware.camera2.CameraManager;
    import android.hardware.camera2.CameraMetadata;
    import android.hardware.camera2.CaptureRequest;
    import android.hardware.camera2.CaptureResult;
    import android.hardware.camera2.DngCreator;
    import android.hardware.camera2.TotalCaptureResult;
    import android.hardware.camera2.params.BlackLevelPattern;
    import android.hardware.camera2.params.ColorSpaceTransform;
    import android.hardware.camera2.params.MeteringRectangle;
    import android.hardware.camera2.params.OutputConfiguration;
    import android.hardware.camera2.params.RggbChannelVector;
    import android.hardware.camera2.params.SessionConfiguration;
    import android.hardware.camera2.params.StreamConfigurationMap;
    import android.media.ExifInterface;
    import android.media.Image;
    import android.media.ImageReader;
    import android.media.MediaScannerConnection;
    import android.net.Uri;
    import android.os.Build;
    import android.os.Bundle;
    import android.os.Environment;
    import android.os.Handler;
    import android.os.HandlerThread;
    import android.provider.MediaStore;
    import android.provider.Settings;
    import android.util.Base64;
    import android.util.Range;
    import android.util.Rational;
    import android.util.Size;
    import android.util.SizeF;
    import android.view.HapticFeedbackConstants;
    import android.view.KeyEvent;
    import android.view.Surface;
    import android.view.TextureView;
    import android.view.View;
    import android.view.ViewGroup;
    import android.view.ViewParent;
    import android.view.WindowManager;
    import android.webkit.JavascriptInterface;
    import android.webkit.PermissionRequest;
    import android.webkit.WebSettings;
    import android.webkit.WebView;
    import android.widget.Toast;
    import androidx.activity.OnBackPressedCallback;
    import androidx.annotation.NonNull;
    import androidx.core.app.ActivityCompat;
    import androidx.core.content.ContextCompat;
    import com.getcapacitor.BridgeActivity;
    import com.getcapacitor.BridgeWebChromeClient;
    import java.io.ByteArrayInputStream;
    import java.io.ByteArrayOutputStream;
    import java.io.File;
    import java.io.FileInputStream;
    import java.io.FileOutputStream;
    import java.io.OutputStream;
    import java.nio.ByteBuffer;
    import java.text.SimpleDateFormat;
    import java.util.ArrayDeque;
    import java.util.ArrayList;
    import java.util.Arrays;
    import java.util.Collections;
    import java.util.Comparator;
    import java.util.Date;
    import java.util.HashMap;
    import java.util.HashSet;
    import java.util.LinkedHashMap;
    import java.util.List;
    import java.util.Locale;
    import java.util.Map;
    import java.util.Set;
    import java.util.UUID;
    import java.util.concurrent.ExecutorService;
    import java.util.concurrent.Executors;
    import java.util.concurrent.LinkedBlockingQueue;
    import java.util.concurrent.ThreadPoolExecutor;
    import java.util.concurrent.TimeUnit;
    import java.util.concurrent.atomic.AtomicInteger;
    import org.json.JSONArray;
    import org.json.JSONObject;

    public class MainActivity extends BridgeActivity {
        private static final int PERMISSION_REQUEST_CODE = 4001;
        private static final int REQUEST_SONY_SD_TREE = 4012;
        private static final long DOUBLE_BACK_EXIT_MS = 2200L;
        private float savedScreenBrightness = -1.0f;
        private boolean screenFlashActive = false;
        private boolean screenFlashAddedKeepOn = false;
        private boolean lastKnownCameraGranted = false;
        private long lastBackPressMs = 0L;
        private final AtomicInteger activeNativeProcJobs = new AtomicInteger(0);
        private final AtomicInteger activeJsProcJobs = new AtomicInteger(0);
        private volatile boolean processingServiceRunning = false;

        // Native Camera2 Live Preview behind transparent WebView
        private TextureView nativePreviewView;
        private HandlerThread camThread;
        private Handler camHandler;
        private final Object camLock = new Object();

        private CameraDevice activeDevice;
        private CameraCaptureSession activeSession;
        private CaptureRequest.Builder activePreviewBuilder;
        private ImageReader activeImageReader;
        private ImageReader activeRawReader;
        private ExecutorService activeSessionExec;
        private final ThreadPoolExecutor procExec = new ThreadPoolExecutor(
            1, 2, 20L, TimeUnit.SECONDS,
            new LinkedBlockingQueue<Runnable>(10),
            new ThreadPoolExecutor.AbortPolicy()
        );
        private Surface activePreviewSurface;

        private boolean nativeCameraWanted = false;
        private boolean nativeTorchEnabled = false;
        private volatile boolean nativeSceneDark = false;
        private volatile int lastAeState = CaptureResult.CONTROL_AE_STATE_INACTIVE;
        private boolean curEnableRaw = false;
        private boolean curSessionHasRaw = false;
        private boolean curSkipHighRes = false;
        private boolean curWantMaxRes = false;
        private boolean curSkipMaxRes = false;
        private boolean curSessionMaxRes = false;
        private boolean curSessionRawIsMaxRes = false;
        private int openGeneration = 0;

        // Active lens parameters
        private String curCameraId = "0";
        private String curPhysicalId = "";
        private String curMode = "direct";
        private float curZoomRatio = 1.0f;
        private String curFacing = "environment";
        private volatile boolean mirrorFrontCamera = true;
        private volatile boolean portraitMode = false;
        private volatile String curAspectRatio = "full";
        private volatile float[] previewRectNorm = null; // [left, top, width, height] in 0..1 view coords
        private volatile int lastAfState = CaptureResult.CONTROL_AF_STATE_INACTIVE;
        private volatile boolean hardwareShutterEnabled = false;
        private volatile boolean aeLocked = false;
        private volatile Uri lastSavedPhotoUri = null;
        private int curEquiv35mm = 24;

        private static final float[] WELL_EXP_LUT = new float[256];
        private static final float[] SRGB_TO_LIN = new float[256];
        private static final int[] LIN_TO_SRGB_4096 = new int[4096];
        static {
            float invTwoSigmaSq = 1f / (2f * 0.24f * 0.24f);
            for (int i = 0; i < 256; i++) {
                float v = i / 255f;
                SRGB_TO_LIN[i] = v <= 0.04045f ? (v / 12.92f) : (float) Math.pow((v + 0.055f) / 1.055f, 2.4f);
                float d = v - 0.50f;
                WELL_EXP_LUT[i] = (float) Math.exp(-(d * d) * invTwoSigmaSq) + 0.008f;
            }
            for (int i = 0; i < 4096; i++) {
                float l = i / 4095f;
                float s = l <= 0.0031308f ? (l * 12.92f) : (1.055f * (float) Math.pow(l, 1f / 2.4f) - 0.055f);
                LIN_TO_SRGB_4096[i] = s <= 0f ? 0 : (s >= 1f ? 255 : Math.round(s * 255f));
            }
        }

        /**
         * Black-point-preserving C1 highlight shoulder (zero haze, zero lifted blacks).
         * Linear 0..0.72 stays untouched for rich shadows & crisp midtone contrast;
         * recovered HDR highlights >0.72 roll off smoothly toward 1.0.
         */
        private static float hdrToneMapScalar(float x) {
            if (x <= 0f) return 0f;
            if (x <= 0.72f) return x;
            float excess = x - 0.72f;
            return 0.72f + (0.28f * excess) / (0.28f + excess);
        }

        private static int linToSrgbByteFast(float l) {
            if (l <= 0f) return 0;
            if (l >= 1f) return 255;
            return LIN_TO_SRGB_4096[(int) (l * 4095f + 0.5f)];
        }

        private static int packToneMappedHdrPixel(float rL, float gL, float bL) {
            float peak = Math.max(rL, Math.max(gL, bL));
            float lHdr = 0.2126f * rL + 0.7152f * gL + 0.0722f * bL;
            if (peak > 0.72f) {
                float mappedPeak = hdrToneMapScalar(peak);
                float scale = mappedPeak / peak;
                rL *= scale;
                gL *= scale;
                bL *= scale;
                float lScaled = lHdr * scale;
                // Roll extreme highlights smoothly toward clean neutral white (no red/pink cast)
                if (peak > 1.05f) {
                    float desat = Math.min(0.85f, (peak - 1.05f) * 0.55f);
                    rL += (lScaled - rL) * desat;
                    gL += (lScaled - gL) * desat;
                    bL += (lScaled - bL) * desat;
                }
            }
            return 0xFF000000 | (linToSrgbByteFast(rL) << 16) | (linToSrgbByteFast(gL) << 8) | linToSrgbByteFast(bL);
        }

        private interface RowTask {
            void run(int rowStart, int rowEnd);
        }

        private static void runRowParallel(int totalRows, final RowTask task) {
            if (totalRows <= 0) return;
            int cores = Math.max(1, Math.min(4, Runtime.getRuntime().availableProcessors()));
            if (cores <= 1 || totalRows < 192) {
                task.run(0, totalRows);
                return;
            }
            final int chunk = (totalRows + cores - 1) / cores;
            final Thread[] workers = new Thread[cores - 1];
            for (int t = 1; t < cores; t++) {
                final int s = t * chunk;
                final int e = Math.min(totalRows, s + chunk);
                if (s >= e) continue;
                Thread th = new Thread(new Runnable() {
                    @Override
                    public void run() {
                        task.run(s, e);
                    }
                });
                th.start();
                workers[t - 1] = th;
            }
            task.run(0, Math.min(totalRows, chunk));
            for (Thread th : workers) {
                if (th != null) {
                    try { th.join(); } catch (InterruptedException ignored) {}
                }
            }
        }

        private static int clampByte(float v) {
            int iv = (int) (v + 0.5f);
            return iv < 0 ? 0 : (iv > 255 ? 255 : iv);
        }
        private String curFallbackLogicalId = "0";
        private int curFallbackMainMm = 24;
        private float curFallbackMinZoom = 1.0f;
        private float curFallbackMaxZoom = 1.0f;
        private CameraCharacteristics curTargetChars = null;
        private CameraCharacteristics curOpenChars = null;
        private Size curPreviewSize = new Size(1920, 1440);
        private Size curJpegSize = new Size(4000, 3000);
        private Size curRawSize = null;

        // Live metering & manual/computational settings
        private volatile int lastAutoIso = 100;
        private volatile long lastAutoExpNs = 16_666_667L;
        private TotalCaptureResult latestPreviewResult = null;
        private JSONObject curSettingsJson = new JSONObject();
        private JSONObject curCompJson = new JSONObject();
        private final CameraCaptureSession.CaptureCallback previewCaptureCallback =
            new CameraCaptureSession.CaptureCallback() {
                @Override
                public void onCaptureCompleted(
                    @NonNull CameraCaptureSession s,
                    @NonNull CaptureRequest req,
                    @NonNull TotalCaptureResult result
                ) {
                    latestPreviewResult = result;
                    Integer aeState = result.get(CaptureResult.CONTROL_AE_STATE);
                    Integer afState = result.get(CaptureResult.CONTROL_AF_STATE);
                    Integer iso = result.get(CaptureResult.SENSOR_SENSITIVITY);
                    Long expNs = result.get(CaptureResult.SENSOR_EXPOSURE_TIME);
                    if (aeState != null) lastAeState = aeState;
                    if (afState != null) lastAfState = afState;
                    if (iso != null && iso > 0) lastAutoIso = iso;
                    if (expNs != null && expNs > 0L) lastAutoExpNs = expNs;
                    if (aeState != null && aeState == CaptureResult.CONTROL_AE_STATE_FLASH_REQUIRED) {
                        nativeSceneDark = true;
                    } else if (iso != null && expNs != null) {
                        // Detect dim indoor scenes reliably for both rear auto-flash and front screen flash
                        nativeSceneDark = iso >= 640 || (iso >= 400 && expNs >= 20_000_000L) || expNs >= 45_000_000L;
                    }
                }
            };

        // Gyroscope steady-hand monitor (only active when comp.stabilize == true)
        private SensorManager gyroManager;
        private SensorEventListener gyroListener;
        private volatile float lastGyroMag = 0f;

        // Concurrent FIFO capture job queue so users can shoot rapidly without blocking (guarded by camLock)
        private static class CaptureJob {
            final String requestId;
            final String mode; // null | "combo" | "hdr" | "denoise" | "antiblur" | "raw" | "raw_combo"
            final int expectedFrames;
            final boolean wantDetail;
            final boolean wantPortrait;
            final boolean isSelfie;
            final int equiv35mm;
            final String rawFormat;
            final int rawOrientation;
            final CameraCharacteristics rawCc;
            final boolean wantAntiBlur;
            final boolean wantDenoise;
            final boolean wantHdr;
            final int baseCount;
            final int hdrExtraCount;
            final List<byte[]> frames = new ArrayList<>();
            final List<RawFrameSnapshot> rawFrames = new ArrayList<>();
            final List<TotalCaptureResult> rawResults = new ArrayList<>();
            TotalCaptureResult rawResult;
            Image rawImage;
            byte[] rawJpegBytes;

            CaptureJob(String requestId, String mode, int expectedFrames, boolean wantDetail,
                       boolean isSelfie, int equiv35mm, String rawFormat, int rawOrientation,
                       CameraCharacteristics rawCc) {
                this(requestId, mode, expectedFrames, wantDetail, false, isSelfie, equiv35mm, rawFormat, rawOrientation, rawCc,
                     false, false, false, 0, 0);
            }

            CaptureJob(String requestId, String mode, int expectedFrames, boolean wantDetail,
                       boolean wantPortrait, boolean isSelfie, int equiv35mm, String rawFormat,
                       int rawOrientation, CameraCharacteristics rawCc) {
                this(requestId, mode, expectedFrames, wantDetail, wantPortrait, isSelfie, equiv35mm, rawFormat, rawOrientation, rawCc,
                     false, false, false, 0, 0);
            }

            CaptureJob(String requestId, String mode, int expectedFrames, boolean wantDetail,
                       boolean wantPortrait, boolean isSelfie, int equiv35mm, String rawFormat,
                       int rawOrientation, CameraCharacteristics rawCc,
                       boolean wantAntiBlur, boolean wantDenoise, boolean wantHdr,
                       int baseCount, int hdrExtraCount) {
                this.requestId = requestId;
                this.mode = mode;
                this.expectedFrames = expectedFrames;
                this.wantDetail = wantDetail;
                this.wantPortrait = wantPortrait;
                this.isSelfie = isSelfie;
                this.equiv35mm = equiv35mm;
                this.rawFormat = rawFormat;
                this.rawOrientation = rawOrientation;
                this.rawCc = rawCc;
                this.wantAntiBlur = wantAntiBlur;
                this.wantDenoise = wantDenoise;
                this.wantHdr = wantHdr;
                this.baseCount = baseCount;
                this.hdrExtraCount = hdrExtraCount;
            }
        }
        private final ArrayDeque<CaptureJob> pendingJobs = new ArrayDeque<>();

        private void updateProcessingNotification(final String labelOverride) {
            updateProcessingNotification(labelOverride, -1);
        }

        private void updateProcessingNotification(final String labelOverride, final int progressPct) {
            final int total = Math.max(0, activeNativeProcJobs.get()) + Math.max(0, activeJsProcJobs.get());
            try {
                if (total <= 0) {
                    if (!processingServiceRunning) return;
                    processingServiceRunning = false;
                    Intent stop = new Intent(this, ProcessingService.class);
                    stop.setAction(ProcessingService.ACTION_STOP);
                    startService(stop);
                    return;
                }
                String label = (labelOverride != null && !labelOverride.trim().isEmpty())
                    ? labelOverride.trim()
                    : ("Processing " + total + (total == 1 ? " photo…" : " photos…"));
                Intent intent = new Intent(this, ProcessingService.class);
                intent.setAction(ProcessingService.ACTION_UPDATE);
                intent.putExtra(ProcessingService.EXTRA_COUNT, total);
                intent.putExtra(ProcessingService.EXTRA_LABEL, label);
                intent.putExtra(ProcessingService.EXTRA_PROGRESS, progressPct);
                intent.putExtra(ProcessingService.EXTRA_MAX, 100);
                if (!processingServiceRunning) {
                    processingServiceRunning = true;
                    ContextCompat.startForegroundService(this, intent);
                } else {
                    startService(intent);
                }
                if (total > 0 && !isFinishing()) {
                    runOnUiThread(new Runnable() {
                        @Override
                        public void run() {
                            keepWebViewAliveIfExporting();
                        }
                    });
                }
            } catch (Exception ignored) {
                processingServiceRunning = false;
            }
        }

        private boolean hasActiveBackgroundExport() {
            return processingServiceRunning
                || activeJsProcJobs.get() > 0
                || activeNativeProcJobs.get() > 0;
        }

        private void keepWebViewAliveIfExporting() {
            if (!hasActiveBackgroundExport() || isFinishing()) return;
            try {
                if (bridge != null && bridge.getWebView() != null) {
                    final WebView wv = bridge.getWebView();
                    wv.resumeTimers();
                    wv.onResume();
                }
            } catch (Exception ignored) {}
        }

        private void scheduleBackgroundWebViewKeepAlive() {
            if (!hasActiveBackgroundExport() || isFinishing()) return;
            keepWebViewAliveIfExporting();
            try {
                if (getWindow() != null && getWindow().getDecorView() != null) {
                    final View decor = getWindow().getDecorView();
                    decor.postDelayed(new Runnable() {
                        @Override
                        public void run() {
                            keepWebViewAliveIfExporting();
                        }
                    }, 120L);
                    decor.postDelayed(new Runnable() {
                        @Override
                        public void run() {
                            keepWebViewAliveIfExporting();
                        }
                    }, 600L);
                }
            } catch (Exception ignored) {}
        }

        private void submitProcTask(final String reqId, final Runnable task) {
            activeNativeProcJobs.incrementAndGet();
            updateProcessingNotification("Developing capture in background…");
            try {
                procExec.execute(new Runnable() {
                    @Override
                    public void run() {
                        try {
                            task.run();
                        } finally {
                            activeNativeProcJobs.decrementAndGet();
                            updateProcessingNotification(null);
                        }
                    }
                });
            } catch (Exception rejected) {
                activeNativeProcJobs.decrementAndGet();
                updateProcessingNotification(null);
                if (reqId != null) notifyNativePhotoReady(reqId, false, "Processing queue busy — please wait a moment");
            }
        }

        private final Map<String, File> capturedFiles = new HashMap<>();
        private final Map<String, byte[]> capturedRamBytes = new HashMap<>();
        private long capturedRamBytesTotal = 0L;
        private static final long MAX_RAM_CAPTURE_ITEM_BYTES = 32L * 1024L * 1024L;
        private static final long MAX_RAM_CAPTURE_TOTAL_BYTES = 64L * 1024L * 1024L;
        private final Map<String, String> captureFilenames = new HashMap<>();
        private final Map<String, String> captureMimes = new HashMap<>();

        private static boolean isRawToJpgMode(String mode) {
            return "raw_jpg".equals(mode)
                || "raw_combo".equals(mode)
                || "raw_hdr".equals(mode)
                || "raw_denoise".equals(mode)
                || "raw_antiblur".equals(mode);
        }

        private static class RawFrameSnapshot {
            final short[] samples;
            final int width;
            final int height;
            RawFrameSnapshot(short[] samples, int width, int height) {
                this.samples = samples;
                this.width = width;
                this.height = height;
            }
        }

        @Override
        public void onCreate(Bundle savedInstanceState) {
            super.onCreate(savedInstanceState);
            camThread = new HandlerThread("FilmSimCam2");
            camThread.start();
            camHandler = new Handler(camThread.getLooper());

            if (this.bridge != null && this.bridge.getWebView() != null) {
                final WebView wv = this.bridge.getWebView();
                WebSettings ws = wv.getSettings();
                ws.setMediaPlaybackRequiresUserGesture(false);
                ws.setJavaScriptEnabled(true);
                savedScreenBrightness = getWindow().getAttributes().screenBrightness;

                // Place native TextureView directly behind the WebView
                ViewParent parent = wv.getParent();
                if (parent instanceof ViewGroup) {
                    ViewGroup root = (ViewGroup) parent;
                    nativePreviewView = new TextureView(this);
                    nativePreviewView.setVisibility(View.GONE);
                    nativePreviewView.setSurfaceTextureListener(new TextureView.SurfaceTextureListener() {
                        @Override
                        public void onSurfaceTextureAvailable(@NonNull SurfaceTexture surface, int width, int height) {
                            synchronized (camLock) {
                                if (nativeCameraWanted) {
                                    scheduleOpenLocked(false);
                                }
                            }
                        }

                        @Override
                        public void onSurfaceTextureSizeChanged(@NonNull SurfaceTexture surface, int width, int height) {
                            configurePreviewTransform(
                                width,
                                height,
                                curPreviewSize.getWidth(),
                                curPreviewSize.getHeight(),
                                "user".equals(curFacing) && !mirrorFrontCamera
                            );
                        }

                        @Override
                        public boolean onSurfaceTextureDestroyed(@NonNull SurfaceTexture surface) {
                            closeCameraAsync();
                            return true;
                        }

                        @Override
                        public void onSurfaceTextureUpdated(@NonNull SurfaceTexture surface) {}
                    });
                    ViewGroup.LayoutParams lp = new ViewGroup.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT,
                        ViewGroup.LayoutParams.MATCH_PARENT
                    );
                    root.addView(nativePreviewView, 0, lp);
                }

                wv.addJavascriptInterface(new FilmSimBridge(this), "AndroidFilmSim");
                SonyImportService.setListener(new SonyImportService.Listener() {
                    @Override
                    public void onStatus(final String statusJson) {
                        runOnUiThread(new Runnable() {
                            @Override
                            public void run() {
                                try {
                                    if (bridge != null && bridge.getWebView() != null) {
                                        bridge.getWebView().evaluateJavascript(
                                            "window.__onSonyStatus && window.__onSonyStatus(" + JSONObject.quote(statusJson) + ");",
                                            null
                                        );
                                    }
                                } catch (Exception ignored) {}
                            }
                        });
                    }

                    @Override
                    public void onPhotoQueued(final String entryJson) {
                        runOnUiThread(new Runnable() {
                            @Override
                            public void run() {
                                try {
                                    if (bridge != null && bridge.getWebView() != null) {
                                        bridge.getWebView().evaluateJavascript(
                                            "window.__onSonyPhotoReceived && window.__onSonyPhotoReceived(" + JSONObject.quote(entryJson) + ");",
                                            null
                                        );
                                    }
                                } catch (Exception ignored) {}
                            }
                        });
                    }

                    @Override
                    public void onLiveViewFrame(final String base64Jpeg) {
                        runOnUiThread(new Runnable() {
                            @Override
                            public void run() {
                                try {
                                    if (bridge != null && bridge.getWebView() != null) {
                                        bridge.getWebView().evaluateJavascript(
                                            "window.__onSonyLiveViewFrame && window.__onSonyLiveViewFrame(" + JSONObject.quote(base64Jpeg) + ");",
                                            null
                                        );
                                    }
                                } catch (Exception ignored) {}
                            }
                        });
                    }
                });
                wv.setWebChromeClient(new BridgeWebChromeClient(this.bridge) {
                    @Override
                    public void onPermissionRequest(final PermissionRequest request) {
                        boolean wantsCamera = false;
                        if (request != null && request.getResources() != null) {
                            for (String res : request.getResources()) {
                                if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(res)) {
                                    wantsCamera = true;
                                    break;
                                }
                            }
                        }
                        if (wantsCamera && ContextCompat.checkSelfPermission(
                                MainActivity.this, Manifest.permission.CAMERA)
                                == PackageManager.PERMISSION_GRANTED) {
                            request.grant(new String[]{ PermissionRequest.RESOURCE_VIDEO_CAPTURE });
                            return;
                        }
                        super.onPermissionRequest(request);
                    }
                });
            }
            lastKnownCameraGranted = ContextCompat.checkSelfPermission(
                this, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED;
            requestRuntimePermissions();

            getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
                @Override
                public void handleOnBackPressed() {
                    final WebView wv = (bridge != null) ? bridge.getWebView() : null;
                    if (wv == null) {
                        confirmDoubleBackExit();
                        return;
                    }
                    wv.evaluateJavascript(
                        "(function(){return Boolean(window.__filmsimHandleBack && window.__filmsimHandleBack());})()",
                        new android.webkit.ValueCallback<String>() {
                            @Override
                            public void onReceiveValue(String value) {
                                if ("true".equals(value)) return;
                                confirmDoubleBackExit();
                            }
                        }
                    );
                }
            });
        }

        private void confirmDoubleBackExit() {
            long now = android.os.SystemClock.elapsedRealtime();
            if (now - lastBackPressMs <= DOUBLE_BACK_EXIT_MS) {
                finish();
            } else {
                lastBackPressMs = now;
                Toast.makeText(this, "Press back again to exit", Toast.LENGTH_SHORT).show();
            }
        }

        @Override
        public void onResume() {
            super.onResume();
            try {
                if (bridge != null && bridge.getWebView() != null) {
                    bridge.getWebView().resumeTimers();
                    bridge.getWebView().onResume();
                }
            } catch (Exception ignored) {}
            boolean granted = ContextCompat.checkSelfPermission(
                this, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED;
            if (granted != lastKnownCameraGranted) {
                lastKnownCameraGranted = granted;
                notifyPermissionsUpdated(granted);
            }
            synchronized (camLock) {
                if (nativeCameraWanted && granted && activeDevice == null) {
                    scheduleOpenLocked(false);
                }
            }
        }

        @Override
        public boolean onKeyDown(int keyCode, KeyEvent event) {
            if (hardwareShutterEnabled && (
                keyCode == KeyEvent.KEYCODE_VOLUME_UP
                || keyCode == KeyEvent.KEYCODE_VOLUME_DOWN
                || keyCode == KeyEvent.KEYCODE_CAMERA
            )) {
                if (event != null && event.getRepeatCount() == 0) {
                    triggerHardwareShutter();
                }
                return true;
            }
            return super.onKeyDown(keyCode, event);
        }

        @Override
        public boolean onKeyUp(int keyCode, KeyEvent event) {
            if (hardwareShutterEnabled && (
                keyCode == KeyEvent.KEYCODE_VOLUME_UP
                || keyCode == KeyEvent.KEYCODE_VOLUME_DOWN
                || keyCode == KeyEvent.KEYCODE_CAMERA
            )) {
                return true;
            }
            return super.onKeyUp(keyCode, event);
        }

        private void triggerHardwareShutter() {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    if (nativePreviewView != null) {
                        nativePreviewView.performHapticFeedback(HapticFeedbackConstants.CLOCK_TICK);
                    }
                    if (bridge != null && bridge.getWebView() != null) {
                        bridge.getWebView().evaluateJavascript(
                            "window.__filmsimHardwareShutter && window.__filmsimHardwareShutter();",
                            null
                        );
                    }
                }
            });
        }

        @Override
        public void onPause() {
            updateGyroRegistration(false);
            closeCameraAsync();
            super.onPause();
            // Capacitor's BridgeActivity.onPause() pauses WebView timers/JS; keep them alive while exporting.
            scheduleBackgroundWebViewKeepAlive();
        }

        @Override
        public void onStop() {
            super.onStop();
            // Prevent Chromium/Android from suspending batch exports when switching apps or locking screen.
            scheduleBackgroundWebViewKeepAlive();
        }

        @Override
        public void onDestroy() {
            updateGyroRegistration(false);
            closeCameraAsync();
            SonyImportService.setListener(null);
            if (isFinishing() && activeNativeProcJobs.get() <= 0) {
                try { procExec.shutdownNow(); } catch (Exception ignored) {}
            }
            if (camThread != null) {
                try { camThread.quitSafely(); } catch (Exception ignored) {}
            }
            super.onDestroy();
        }

        @Override
        protected void onActivityResult(int requestCode, int resultCode, Intent data) {
            super.onActivityResult(requestCode, resultCode, data);
            if (requestCode == REQUEST_SONY_SD_TREE && resultCode == Activity.RESULT_OK && data != null) {
                Uri treeUri = data.getData();
                if (treeUri != null) {
                    int takeFlags = data.getFlags() & (Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
                    try {
                        getContentResolver().takePersistableUriPermission(treeUri, Intent.FLAG_GRANT_READ_URI_PERMISSION);
                    } catch (Exception ignored) {}
                    SonyImportService.saveSdTreeUri(this, treeUri.toString());
                }
            }
        }

        @Override
        public void onRequestPermissionsResult(int requestCode, @NonNull String[] permissions, @NonNull int[] grantResults) {
            super.onRequestPermissionsResult(requestCode, permissions, grantResults);
            if (requestCode == PERMISSION_REQUEST_CODE) {
                boolean granted = ContextCompat.checkSelfPermission(
                    this, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED;
                lastKnownCameraGranted = granted;
                notifyPermissionsUpdated(granted);
            }
        }

        private void notifyPermissionsUpdated(final boolean cameraGranted) {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    if (bridge != null && bridge.getWebView() != null) {
                        bridge.getWebView().evaluateJavascript(
                            "if(window.__filmsimPermissionsUpdated){window.__filmsimPermissionsUpdated(" +
                            (cameraGranted ? "true" : "false") + ");}",
                            null
                        );
                    }
                }
            });
        }

        private void emitCameraState(final JSONObject payload) {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    if (bridge != null && bridge.getWebView() != null) {
                        bridge.getWebView().evaluateJavascript(
                            "if(window.__filmsimNativeCameraState){window.__filmsimNativeCameraState(" +
                            payload.toString() + ");}",
                            null
                        );
                    }
                }
            });
        }

        private void emitCameraError(String msg) {
            try {
                JSONObject obj = new JSONObject();
                obj.put("state", "error");
                obj.put("error", msg == null ? "Native camera error" : msg);
                emitCameraState(obj);
            } catch (Exception ignored) {}
        }

        private void setWebViewTransparent(final boolean transparent) {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    if (bridge != null && bridge.getWebView() != null) {
                        WebView wv = bridge.getWebView();
                        int bg = transparent ? Color.TRANSPARENT : Color.parseColor("#0b0b0c");
                        wv.setBackgroundColor(bg);
                        if (wv.getBackground() != null) {
                            wv.getBackground().setAlpha(transparent ? 0 : 255);
                        }
                        wv.invalidate();
                    }
                    if (nativePreviewView != null) {
                        nativePreviewView.setOpaque(true);
                        nativePreviewView.setVisibility(transparent ? View.VISIBLE : View.GONE);
                        if (transparent && nativePreviewView.getWidth() > 0 && nativePreviewView.getHeight() > 0) {
                            configurePreviewTransform(
                                nativePreviewView.getWidth(),
                                nativePreviewView.getHeight(),
                                curPreviewSize.getWidth(),
                                curPreviewSize.getHeight(),
                                "user".equals(curFacing) && !mirrorFrontCamera
                            );
                        }
                        nativePreviewView.invalidate();
                    }
                }
            });
        }

        private void requestRuntimePermissions() {
            List<String> needed = new ArrayList<>();
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA)
                    != PackageManager.PERMISSION_GRANTED) {
                needed.add(Manifest.permission.CAMERA);
            }
            if (Build.VERSION.SDK_INT >= 33) {
                if (ContextCompat.checkSelfPermission(this, Manifest.permission.READ_MEDIA_IMAGES)
                        != PackageManager.PERMISSION_GRANTED) {
                    needed.add(Manifest.permission.READ_MEDIA_IMAGES);
                }
                if (ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS)
                        != PackageManager.PERMISSION_GRANTED) {
                    needed.add(Manifest.permission.POST_NOTIFICATIONS);
                }
            } else {
                if (ContextCompat.checkSelfPermission(this, Manifest.permission.READ_EXTERNAL_STORAGE)
                        != PackageManager.PERMISSION_GRANTED) {
                    needed.add(Manifest.permission.READ_EXTERNAL_STORAGE);
                }
                if (Build.VERSION.SDK_INT <= 29 &&
                        ContextCompat.checkSelfPermission(this, Manifest.permission.WRITE_EXTERNAL_STORAGE)
                        != PackageManager.PERMISSION_GRANTED) {
                    needed.add(Manifest.permission.WRITE_EXTERNAL_STORAGE);
                }
            }
            if (!needed.isEmpty()) {
                ActivityCompat.requestPermissions(
                    this,
                    needed.toArray(new String[0]),
                    PERMISSION_REQUEST_CODE
                );
            }
        }

        private void setWindowBrightness(final boolean active) {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    WindowManager.LayoutParams lp = getWindow().getAttributes();
                    if (active) {
                        if (!screenFlashActive) {
                            savedScreenBrightness = lp.screenBrightness;
                            screenFlashActive = true;
                        }
                        lp.screenBrightness = WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_FULL;
                        if ((lp.flags & WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON) == 0) {
                            getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                            screenFlashAddedKeepOn = true;
                        }
                    } else {
                        if (screenFlashActive) {
                            lp.screenBrightness = savedScreenBrightness;
                            screenFlashActive = false;
                        }
                        if (screenFlashAddedKeepOn) {
                            getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                            screenFlashAddedKeepOn = false;
                        }
                    }
                    getWindow().setAttributes(lp);
                }
            });
        }

        private void notifyNativePhotoReady(final String requestId, final boolean ok, final String errMsg) {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    if (bridge != null && bridge.getWebView() != null) {
                        WebView wv = bridge.getWebView();
                        String safeErr = JSONObject.quote(errMsg == null ? "" : errMsg);
                        String safeId = JSONObject.quote(requestId == null ? "" : requestId);
                        wv.evaluateJavascript(
                            "if(window.__filmsimNativePhotoReady){window.__filmsimNativePhotoReady(" +
                            safeId + "," + (ok ? "true" : "false") + "," + safeErr + ");}",
                            null
                        );
                    }
                }
            });
        }

        private void notifyCaptureStatus(final String requestId, final String label) {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    if (bridge != null && bridge.getWebView() != null) {
                        WebView wv = bridge.getWebView();
                        String safeId = JSONObject.quote(requestId == null ? "" : requestId);
                        String safeLabel = JSONObject.quote(label == null ? "" : label);
                        wv.evaluateJavascript(
                            "if(window.__filmsimNativeCaptureStatus){window.__filmsimNativeCaptureStatus(" +
                            safeId + "," + safeLabel + ");}",
                            null
                        );
                    }
                }
            });
        }

        private synchronized void updateGyroRegistration(boolean enable) {
            if (enable) {
                if (gyroListener != null) return;
                try {
                    if (gyroManager == null) {
                        gyroManager = (SensorManager) getSystemService(Context.SENSOR_SERVICE);
                    }
                    if (gyroManager == null) return;
                    Sensor gyro = gyroManager.getDefaultSensor(Sensor.TYPE_GYROSCOPE);
                    if (gyro == null) return;
                    gyroListener = new SensorEventListener() {
                        @Override
                        public void onSensorChanged(SensorEvent event) {
                            if (event.values != null && event.values.length >= 3) {
                                float x = event.values[0];
                                float y = event.values[1];
                                float z = event.values[2];
                                lastGyroMag = (float) Math.sqrt(x * x + y * y + z * z);
                            }
                        }
                        @Override
                        public void onAccuracyChanged(Sensor sensor, int accuracy) {}
                    };
                    gyroManager.registerListener(gyroListener, gyro, SensorManager.SENSOR_DELAY_UI);
                } catch (Exception ignored) {}
            } else {
                if (gyroManager != null && gyroListener != null) {
                    try { gyroManager.unregisterListener(gyroListener); } catch (Exception ignored) {}
                }
                gyroListener = null;
                lastGyroMag = 0f;
            }
        }

        private boolean supportsRawCamera(CameraCharacteristics cc) {
            if (cc == null) return false;
            try {
                int[] caps = cc.get(CameraCharacteristics.REQUEST_AVAILABLE_CAPABILITIES);
                boolean hasRawCap = false;
                if (caps != null) {
                    for (int c : caps) {
                        if (c == CameraCharacteristics.REQUEST_AVAILABLE_CAPABILITIES_RAW) {
                            hasRawCap = true;
                            break;
                        }
                    }
                }
                if (!hasRawCap) return false;
                StreamConfigurationMap map = cc.get(CameraCharacteristics.SCALER_STREAM_CONFIGURATION_MAP);
                if (map == null) return false;
                Size[] rawSizes = map.getOutputSizes(ImageFormat.RAW_SENSOR);
                return rawSizes != null && rawSizes.length > 0;
            } catch (Exception e) {
                return false;
            }
        }

        private Size chooseLargestRawSize(StreamConfigurationMap map) {
            if (map == null) return null;
            Size[] sizes = map.getOutputSizes(ImageFormat.RAW_SENSOR);
            if (sizes == null || sizes.length == 0) return null;
            Size best = sizes[0];
            long bestPx = (long) best.getWidth() * best.getHeight();
            for (Size s : sizes) {
                long px = (long) s.getWidth() * s.getHeight();
                if (px > bestPx) {
                    bestPx = px;
                    best = s;
                }
            }
            return best;
        }

        private boolean intArrayContains(int[] arr, int target) {
            if (arr == null) return false;
            for (int v : arr) {
                if (v == target) return true;
            }
            return false;
        }

        private JSONObject buildCapabilitiesJson(CameraCharacteristics targetCc, CameraCharacteristics openCc) {
            JSONObject c = new JSONObject();
            try {
                CameraCharacteristics cc = targetCc != null ? targetCc : openCc;
                Range<Integer> isoRange = cc.get(CameraCharacteristics.SENSOR_INFO_SENSITIVITY_RANGE);
                if (isoRange == null && openCc != null) isoRange = openCc.get(CameraCharacteristics.SENSOR_INFO_SENSITIVITY_RANGE);
                c.put("isoMin", isoRange != null ? isoRange.getLower() : 50);
                c.put("isoMax", isoRange != null ? isoRange.getUpper() : 3200);

                Range<Long> expRange = cc.get(CameraCharacteristics.SENSOR_INFO_EXPOSURE_TIME_RANGE);
                if (expRange == null && openCc != null) expRange = openCc.get(CameraCharacteristics.SENSOR_INFO_EXPOSURE_TIME_RANGE);
                long expMin = expRange != null ? expRange.getLower() : 100_000L;
                long expMax = expRange != null ? Math.min(expRange.getUpper(), 30_000_000_000L) : 1_000_000_000L;
                c.put("expMinNs", expMin);
                c.put("expMaxNs", expMax);

                Float minFocus = cc.get(CameraCharacteristics.LENS_INFO_MINIMUM_FOCUS_DISTANCE);
                if (minFocus == null && openCc != null) minFocus = openCc.get(CameraCharacteristics.LENS_INFO_MINIMUM_FOCUS_DISTANCE);
                c.put("minFocusDist", minFocus != null ? (double) minFocus : 0.0);

                Range<Integer> evRange = cc.get(CameraCharacteristics.CONTROL_AE_COMPENSATION_RANGE);
                Rational evStepRat = cc.get(CameraCharacteristics.CONTROL_AE_COMPENSATION_STEP);
                if (evRange == null && openCc != null) evRange = openCc.get(CameraCharacteristics.CONTROL_AE_COMPENSATION_RANGE);
                if (evStepRat == null && openCc != null) evStepRat = openCc.get(CameraCharacteristics.CONTROL_AE_COMPENSATION_STEP);
                float evStep = evStepRat != null && evStepRat.floatValue() > 0f ? evStepRat.floatValue() : (1f / 3f);
                c.put("evMin", evRange != null ? evRange.getLower() : -6);
                c.put("evMax", evRange != null ? evRange.getUpper() : 6);
                c.put("evStep", (double) evStep);

                c.put("supportsRaw", supportsRawCamera(targetCc) || supportsRawCamera(openCc));
                Size maxResCap = chooseBestMaxResJpegSize(targetCc);
                if (maxResCap == null && openCc != null) maxResCap = chooseBestMaxResJpegSize(openCc);
                double stdMpCap = computeStandardMaxJpegMp(targetCc);
                if (stdMpCap <= 0 && openCc != null) stdMpCap = computeStandardMaxJpegMp(openCc);
                boolean hasMaxResCap = maxResCap != null && ((double) maxResCap.getWidth() * maxResCap.getHeight() / 1_000_000.0) > stdMpCap + 2.0;
                c.put("supportsMaxRes", hasMaxResCap);
                if (hasMaxResCap) {
                    double mrMp = Math.round(((double) maxResCap.getWidth() * maxResCap.getHeight() / 1_000_000.0) * 10.0) / 10.0;
                    c.put("maxResMp", mrMp);
                    c.put("maxResWidth", maxResCap.getWidth());
                    c.put("maxResHeight", maxResCap.getHeight());
                }
                int[] ois = cc.get(CameraCharacteristics.LENS_INFO_AVAILABLE_OPTICAL_STABILIZATION);
                c.put("supportsOis", intArrayContains(ois, CameraMetadata.LENS_OPTICAL_STABILIZATION_MODE_ON));
                int[] eis = cc.get(CameraCharacteristics.CONTROL_AVAILABLE_VIDEO_STABILIZATION_MODES);
                c.put("supportsEis", intArrayContains(eis, CameraMetadata.CONTROL_VIDEO_STABILIZATION_MODE_ON));
                int[] scenes = cc.get(CameraCharacteristics.CONTROL_AVAILABLE_SCENE_MODES);
                c.put("supportsHdrScene", intArrayContains(scenes, CameraMetadata.CONTROL_SCENE_MODE_HDR));
                int[] tonemaps = cc.get(CameraCharacteristics.TONEMAP_AVAILABLE_TONE_MAP_MODES);
                c.put("supportsTonemap", intArrayContains(tonemaps, CameraMetadata.TONEMAP_MODE_CONTRAST_CURVE));
                c.put("hasFlash", Boolean.TRUE.equals(cc.get(CameraCharacteristics.FLASH_INFO_AVAILABLE))
                    || (openCc != null && Boolean.TRUE.equals(openCc.get(CameraCharacteristics.FLASH_INFO_AVAILABLE))));
            } catch (Exception ignored) {}
            return c;
        }

        private Range<Integer> chooseBestPreviewFpsRange(CameraCharacteristics cc, CameraCharacteristics openCc) {
            Range<Integer>[] ranges = cc.get(CameraCharacteristics.CONTROL_AE_AVAILABLE_TARGET_FPS_RANGES);
            if ((ranges == null || ranges.length == 0) && openCc != null) {
                ranges = openCc.get(CameraCharacteristics.CONTROL_AE_AVAILABLE_TARGET_FPS_RANGES);
            }
            if (ranges == null || ranges.length == 0) return null;

            Range<Integer> bestVar60 = null;
            Range<Integer> bestFixed60 = null;
            Range<Integer> bestHigh = null;
            for (Range<Integer> r : ranges) {
                if (r == null) continue;
                int lo = r.getLower();
                int hi = r.getUpper();
                if (hi > 60 || hi <= 0 || lo <= 0) continue;
                // Prefer variable 60fps (e.g. [30, 60]) so normal light runs at 60Hz while dark scenes stay bright
                if (hi == 60 && lo < 60 && lo <= 30) {
                    if (bestVar60 == null || lo > bestVar60.getLower()) {
                        bestVar60 = r;
                    }
                } else if (hi == 60) {
                    if (bestFixed60 == null || lo < bestFixed60.getLower()) {
                        bestFixed60 = r;
                    }
                } else {
                    if (bestHigh == null
                        || hi > bestHigh.getUpper()
                        || (hi == bestHigh.getUpper() && lo > bestHigh.getLower())) {
                        bestHigh = r;
                    }
                }
            }
            if (bestVar60 != null) return bestVar60;
            if (bestFixed60 != null) return bestFixed60;
            return bestHigh;
        }

        private void applyControlsToBuilder(
            CaptureRequest.Builder builder,
            CameraCharacteristics openCc,
            CameraCharacteristics targetCc,
            String facing,
            JSONObject settings,
            JSONObject comp,
            boolean forStill,
            String flashMode,
            Integer evOverrideSteps,
            Float expMultiplier
        ) {
            if (builder == null) return;
            CameraCharacteristics cc = targetCc != null ? targetCc : openCc;
            if (cc == null) return;
            if (settings == null) settings = new JSONObject();
            if (comp == null) comp = new JSONObject();

            String mode = settings.optString("mode", "auto");
            boolean hasManualIso = !settings.isNull("iso") && settings.optInt("iso", -1) > 0;
            boolean hasManualExp = !settings.isNull("exposureTimeNs") && settings.optLong("exposureTimeNs", -1L) > 0L;
            boolean manualAe = "manual".equals(mode) && (hasManualIso || hasManualExp);

            Range<Integer> isoRange = cc.get(CameraCharacteristics.SENSOR_INFO_SENSITIVITY_RANGE);
            Range<Long> expRange = cc.get(CameraCharacteristics.SENSOR_INFO_EXPOSURE_TIME_RANGE);
            Range<Integer> evRange = cc.get(CameraCharacteristics.CONTROL_AE_COMPENSATION_RANGE);
            Rational evStepRat = cc.get(CameraCharacteristics.CONTROL_AE_COMPENSATION_STEP);
            float evStep = (evStepRat != null && evStepRat.floatValue() > 0f) ? evStepRat.floatValue() : (1f / 3f);

            try {
                if (manualAe && isoRange != null && expRange != null) {
                    builder.set(CaptureRequest.CONTROL_MODE, CameraMetadata.CONTROL_MODE_AUTO);
                    builder.set(CaptureRequest.CONTROL_AE_MODE, CaptureRequest.CONTROL_AE_MODE_OFF);
                    int isoVal = hasManualIso ? settings.optInt("iso", lastAutoIso) : lastAutoIso;
                    isoVal = Math.max(isoRange.getLower(), Math.min(isoRange.getUpper(), isoVal));
                    long expVal = hasManualExp ? settings.optLong("exposureTimeNs", lastAutoExpNs) : lastAutoExpNs;
                    if (expMultiplier != null && expMultiplier > 0.05f) {
                        expVal = Math.round(expVal * expMultiplier);
                    }
                    expVal = Math.max(expRange.getLower(), Math.min(Math.min(expRange.getUpper(), 30_000_000_000L), expVal));
                    // Keep live preview responsive instead of freezing 10–30s per preview frame
                    long appliedExp = forStill ? expVal : Math.min(expVal, 100_000_000L);
                    builder.set(CaptureRequest.SENSOR_SENSITIVITY, isoVal);
                    builder.set(CaptureRequest.SENSOR_EXPOSURE_TIME, appliedExp);
                    Long maxFrameDur = cc.get(CameraCharacteristics.SENSOR_INFO_MAX_FRAME_DURATION);
                    long desiredFrameDur = Math.max(appliedExp, 33_333_333L);
                    if (maxFrameDur != null && maxFrameDur > 0L) {
                        desiredFrameDur = Math.min(maxFrameDur, desiredFrameDur);
                    }
                    builder.set(CaptureRequest.SENSOR_FRAME_DURATION, desiredFrameDur);
                    if (forStill) {
                        builder.set(CaptureRequest.FLASH_MODE,
                            ("on".equals(flashMode) && "environment".equals(facing))
                                ? CaptureRequest.FLASH_MODE_TORCH
                                : CaptureRequest.FLASH_MODE_OFF);
                    } else {
                        builder.set(CaptureRequest.FLASH_MODE,
                            (nativeTorchEnabled && "environment".equals(facing))
                                ? CaptureRequest.FLASH_MODE_TORCH
                                : CaptureRequest.FLASH_MODE_OFF);
                    }
                } else {
                    builder.set(CaptureRequest.CONTROL_MODE, CameraMetadata.CONTROL_MODE_AUTO);
                    if (forStill) {
                        if ("on".equals(flashMode) && "environment".equals(facing)) {
                            builder.set(CaptureRequest.CONTROL_AE_MODE, CaptureRequest.CONTROL_AE_MODE_ON_ALWAYS_FLASH);
                        } else if ("auto".equals(flashMode) && "environment".equals(facing)) {
                            builder.set(CaptureRequest.CONTROL_AE_MODE, CaptureRequest.CONTROL_AE_MODE_ON_AUTO_FLASH);
                        } else if (nativeTorchEnabled && "environment".equals(facing)) {
                            builder.set(CaptureRequest.CONTROL_AE_MODE, CaptureRequest.CONTROL_AE_MODE_ON);
                            builder.set(CaptureRequest.FLASH_MODE, CaptureRequest.FLASH_MODE_TORCH);
                        } else {
                            builder.set(CaptureRequest.CONTROL_AE_MODE, CaptureRequest.CONTROL_AE_MODE_ON);
                            builder.set(CaptureRequest.FLASH_MODE, CaptureRequest.FLASH_MODE_OFF);
                        }
                    } else {
                        builder.set(CaptureRequest.CONTROL_AE_MODE, CaptureRequest.CONTROL_AE_MODE_ON);
                        builder.set(CaptureRequest.FLASH_MODE,
                            (nativeTorchEnabled && "environment".equals(facing))
                                ? CaptureRequest.FLASH_MODE_TORCH
                                : CaptureRequest.FLASH_MODE_OFF);
                        Range<Integer> fpsRange = chooseBestPreviewFpsRange(cc, openCc);
                        if (fpsRange != null) {
                            builder.set(CaptureRequest.CONTROL_AE_TARGET_FPS_RANGE, fpsRange);
                        }
                    }
                    if (evRange != null) {
                        int evSteps = evOverrideSteps != null
                            ? evOverrideSteps
                            : Math.round((float) settings.optDouble("evComp", 0.0) / evStep);
                        evSteps = Math.max(evRange.getLower(), Math.min(evRange.getUpper(), evSteps));
                        builder.set(CaptureRequest.CONTROL_AE_EXPOSURE_COMPENSATION, evSteps);
                    }
                }
            } catch (Exception ignored) {}

            // Focus: manual focus distance if set and supported, else continuous AF
            try {
                Float minFocus = cc.get(CameraCharacteristics.LENS_INFO_MINIMUM_FOCUS_DISTANCE);
                boolean hasManualFocus = !settings.isNull("focusDistance") && minFocus != null && minFocus > 0f;
                if (hasManualFocus) {
                    float dist = (float) Math.max(0.0, Math.min(minFocus, settings.optDouble("focusDistance", 0.0)));
                    builder.set(CaptureRequest.CONTROL_AF_MODE, CaptureRequest.CONTROL_AF_MODE_OFF);
                    builder.set(CaptureRequest.LENS_FOCUS_DISTANCE, dist);
                } else {
                    builder.set(CaptureRequest.CONTROL_AF_MODE, CaptureRequest.CONTROL_AF_MODE_CONTINUOUS_PICTURE);
                }
            } catch (Exception ignored) {}

            // White Balance preset
            try {
                int[] wbModes = cc.get(CameraCharacteristics.CONTROL_AWB_AVAILABLE_MODES);
                String wbStr = settings.optString("wbMode", "auto");
                int desiredWb = CaptureRequest.CONTROL_AWB_MODE_AUTO;
                if ("daylight".equals(wbStr)) desiredWb = CaptureRequest.CONTROL_AWB_MODE_DAYLIGHT;
                else if ("cloudy".equals(wbStr)) desiredWb = CaptureRequest.CONTROL_AWB_MODE_CLOUDY_DAYLIGHT;
                else if ("shade".equals(wbStr)) desiredWb = CaptureRequest.CONTROL_AWB_MODE_SHADE;
                else if ("incandescent".equals(wbStr)) desiredWb = CaptureRequest.CONTROL_AWB_MODE_INCANDESCENT;
                else if ("fluorescent".equals(wbStr)) desiredWb = CaptureRequest.CONTROL_AWB_MODE_FLUORESCENT;
                if (intArrayContains(wbModes, desiredWb)) {
                    builder.set(CaptureRequest.CONTROL_AWB_MODE, desiredWb);
                } else {
                    builder.set(CaptureRequest.CONTROL_AWB_MODE, CaptureRequest.CONTROL_AWB_MODE_AUTO);
                }
            } catch (Exception ignored) {}

            // Stock-camera / GCam-grade ISP quality settings (OIS always on when supported)
            boolean wantDenoise = comp.optBoolean("denoise", false);
            try {
                int[] ois = cc.get(CameraCharacteristics.LENS_INFO_AVAILABLE_OPTICAL_STABILIZATION);
                if (intArrayContains(ois, CameraMetadata.LENS_OPTICAL_STABILIZATION_MODE_ON)) {
                    builder.set(CaptureRequest.LENS_OPTICAL_STABILIZATION_MODE, CameraMetadata.LENS_OPTICAL_STABILIZATION_MODE_ON);
                }
            } catch (Exception ignored) {}
            if (forStill) {
                try {
                    builder.set(CaptureRequest.CONTROL_CAPTURE_INTENT, CameraMetadata.CONTROL_CAPTURE_INTENT_STILL_CAPTURE);
                } catch (Exception ignored) {}
                try {
                    int[] ccModes = cc.get(CameraCharacteristics.COLOR_CORRECTION_AVAILABLE_ABERRATION_MODES);
                    if (intArrayContains(ccModes, CameraMetadata.COLOR_CORRECTION_ABERRATION_MODE_HIGH_QUALITY)) {
                        builder.set(CaptureRequest.COLOR_CORRECTION_ABERRATION_MODE, CameraMetadata.COLOR_CORRECTION_ABERRATION_MODE_HIGH_QUALITY);
                    }
                } catch (Exception ignored) {}
                try {
                    builder.set(CaptureRequest.COLOR_CORRECTION_MODE, CameraMetadata.COLOR_CORRECTION_MODE_HIGH_QUALITY);
                } catch (Exception ignored) {}
                try {
                    int[] hpModes = cc.get(CameraCharacteristics.HOT_PIXEL_AVAILABLE_HOT_PIXEL_MODES);
                    if (intArrayContains(hpModes, CameraMetadata.HOT_PIXEL_MODE_HIGH_QUALITY)) {
                        builder.set(CaptureRequest.HOT_PIXEL_MODE, CameraMetadata.HOT_PIXEL_MODE_HIGH_QUALITY);
                    }
                } catch (Exception ignored) {}
                try {
                    int[] tmModes = cc.get(CameraCharacteristics.TONEMAP_AVAILABLE_TONE_MAP_MODES);
                    if (intArrayContains(tmModes, CameraMetadata.TONEMAP_MODE_HIGH_QUALITY)) {
                        builder.set(CaptureRequest.TONEMAP_MODE, CameraMetadata.TONEMAP_MODE_HIGH_QUALITY);
                    }
                } catch (Exception ignored) {}
                if (Build.VERSION.SDK_INT >= 28) {
                    try {
                        int[] distModes = cc.get(CameraCharacteristics.DISTORTION_CORRECTION_AVAILABLE_MODES);
                        if (intArrayContains(distModes, CameraMetadata.DISTORTION_CORRECTION_MODE_HIGH_QUALITY)) {
                            builder.set(CaptureRequest.DISTORTION_CORRECTION_MODE, CameraMetadata.DISTORTION_CORRECTION_MODE_HIGH_QUALITY);
                        }
                    } catch (Exception ignored) {}
                }
            }
            try {
                int[] nrModes = cc.get(CameraCharacteristics.NOISE_REDUCTION_AVAILABLE_NOISE_REDUCTION_MODES);
                if ((forStill || wantDenoise) && intArrayContains(nrModes, CameraMetadata.NOISE_REDUCTION_MODE_HIGH_QUALITY)) {
                    builder.set(CaptureRequest.NOISE_REDUCTION_MODE, CameraMetadata.NOISE_REDUCTION_MODE_HIGH_QUALITY);
                } else if (intArrayContains(nrModes, CameraMetadata.NOISE_REDUCTION_MODE_FAST)) {
                    builder.set(CaptureRequest.NOISE_REDUCTION_MODE, CameraMetadata.NOISE_REDUCTION_MODE_FAST);
                }
            } catch (Exception ignored) {}
            try {
                int[] edgeModes = cc.get(CameraCharacteristics.EDGE_AVAILABLE_EDGE_MODES);
                if (forStill && intArrayContains(edgeModes, CameraMetadata.EDGE_MODE_HIGH_QUALITY)) {
                    builder.set(CaptureRequest.EDGE_MODE, CameraMetadata.EDGE_MODE_HIGH_QUALITY);
                } else if (intArrayContains(edgeModes, CameraMetadata.EDGE_MODE_FAST)) {
                    builder.set(CaptureRequest.EDGE_MODE, CameraMetadata.EDGE_MODE_FAST);
                }
            } catch (Exception ignored) {}
        }

        private int exifOrientationFromDegrees(int deg) {
            int norm = ((deg % 360) + 360) % 360;
            if (norm == 90) return ExifInterface.ORIENTATION_ROTATE_90;
            if (norm == 180) return ExifInterface.ORIENTATION_ROTATE_180;
            if (norm == 270) return ExifInterface.ORIENTATION_ROTATE_270;
            return ExifInterface.ORIENTATION_NORMAL;
        }

        private int readExifOrientation(byte[] bytes) {
            try {
                ExifInterface exif = new ExifInterface(new ByteArrayInputStream(bytes));
                return exif.getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL);
            } catch (Exception ignored) {
                return ExifInterface.ORIENTATION_NORMAL;
            }
        }

        private int rotationDegreesFromExif(int ori) {
            if (ori == ExifInterface.ORIENTATION_ROTATE_90 || ori == ExifInterface.ORIENTATION_TRANSPOSE) return 90;
            if (ori == ExifInterface.ORIENTATION_ROTATE_180) return 180;
            if (ori == ExifInterface.ORIENTATION_ROTATE_270 || ori == ExifInterface.ORIENTATION_TRANSVERSE) return 270;
            return 0;
        }

        private byte[] copyExifTags(byte[] srcJpeg, byte[] dstJpeg, int orientationTag) {
            File tmpFile = null;
            try {
                ExifInterface src = new ExifInterface(new ByteArrayInputStream(srcJpeg));
                tmpFile = File.createTempFile("filmsim_exif_", ".jpg", getCacheDir());
                FileOutputStream fos = new FileOutputStream(tmpFile);
                fos.write(dstJpeg);
                fos.flush();
                fos.close();

                ExifInterface dst = new ExifInterface(tmpFile.getAbsolutePath());
                String[] tags = new String[] {
                    ExifInterface.TAG_MAKE,
                    ExifInterface.TAG_MODEL,
                    ExifInterface.TAG_DATETIME,
                    ExifInterface.TAG_DATETIME_ORIGINAL,
                    ExifInterface.TAG_EXPOSURE_TIME,
                    ExifInterface.TAG_F_NUMBER,
                    ExifInterface.TAG_ISO_SPEED_RATINGS,
                    ExifInterface.TAG_FOCAL_LENGTH,
                    ExifInterface.TAG_FOCAL_LENGTH_IN_35MM_FILM,
                    ExifInterface.TAG_WHITE_BALANCE,
                    ExifInterface.TAG_FLASH,
                    ExifInterface.TAG_APERTURE_VALUE,
                    ExifInterface.TAG_SHUTTER_SPEED_VALUE,
                    ExifInterface.TAG_EXPOSURE_BIAS_VALUE
                };
                for (String tag : tags) {
                    String val = src.getAttribute(tag);
                    if (val != null) dst.setAttribute(tag, val);
                }
                dst.setAttribute(ExifInterface.TAG_ORIENTATION, String.valueOf(orientationTag));
                dst.saveAttributes();

                byte[] outBytes = new byte[(int) tmpFile.length()];
                java.io.FileInputStream fis = new java.io.FileInputStream(tmpFile);
                int read = 0;
                while (read < outBytes.length) {
                    int r = fis.read(outBytes, read, outBytes.length - read);
                    if (r <= 0) break;
                    read += r;
                }
                fis.close();
                return read == outBytes.length ? outBytes : dstJpeg;
            } catch (Exception ignored) {
                return dstJpeg;
            } finally {
                if (tmpFile != null) {
                    try { tmpFile.delete(); } catch (Exception ignored) {}
                }
            }
        }

        private static class FrameProxy {
            int w;
            int h;
            float[] luma;
            float mean;
            float std;
            double sharpness;
            float noiseSigma;
        }

        private Bitmap decodeProxyBitmap(byte[] bytes, int maxEdge) {
            BitmapFactory.Options bounds = new BitmapFactory.Options();
            bounds.inJustDecodeBounds = true;
            BitmapFactory.decodeByteArray(bytes, 0, bytes.length, bounds);
            int sample = 1;
            int longest = Math.max(bounds.outWidth, bounds.outHeight);
            while (longest / sample > maxEdge) {
                sample *= 2;
            }
            BitmapFactory.Options opts = new BitmapFactory.Options();
            opts.inSampleSize = sample;
            opts.inPreferredConfig = Bitmap.Config.ARGB_8888;
            return BitmapFactory.decodeByteArray(bytes, 0, bytes.length, opts);
        }

        private FrameProxy analyzeFrameProxy(byte[] bytes) {
            Bitmap bmp = null;
            try {
                bmp = decodeProxyBitmap(bytes, 192);
                if (bmp == null) return null;
                int w = bmp.getWidth();
                int h = bmp.getHeight();
                if (w < 8 || h < 8) return null;
                int n = w * h;
                int[] px = new int[n];
                bmp.getPixels(px, 0, w, 0, 0, w, h);
                float[] luma = new float[n];
                double meanSum = 0.0;
                for (int i = 0; i < n; i++) {
                    int p = px[i];
                    float y = 0.299f * ((p >> 16) & 255) + 0.587f * ((p >> 8) & 255) + 0.114f * (p & 255);
                    luma[i] = y;
                    meanSum += y;
                }
                float mean = (float) (meanSum / Math.max(1, n));
                double varSum = 0.0;
                for (int i = 0; i < n; i++) {
                    float d = luma[i] - mean;
                    varSum += d * d;
                }
                float std = (float) Math.max(1.0, Math.sqrt(varSum / Math.max(1, n)));

                double tenenSum = 0.0;
                double lapSum = 0.0;
                double lapSq = 0.0;
                int count = 0;
                List<Float> absLaps = new ArrayList<>((w * h) / 16 + 4);
                for (int y = 1; y < h - 1; y++) {
                    int row = y * w;
                    for (int x = 1; x < w - 1; x++) {
                        int idx = row + x;
                        float gx = luma[idx + 1] - luma[idx - 1];
                        float gy = luma[idx + w] - luma[idx - w];
                        tenenSum += gx * gx + gy * gy;
                        float lap = luma[idx - w] + luma[idx + w] + luma[idx - 1] + luma[idx + 1] - 4f * luma[idx];
                        lapSum += lap;
                        lapSq += lap * lap;
                        if ((x & 3) == 0 && (y & 3) == 0) absLaps.add(Math.abs(lap));
                        count++;
                    }
                }
                double lapMean = count > 0 ? lapSum / count : 0.0;
                double lapVar = count > 0 ? Math.max(0.0, (lapSq / count) - (lapMean * lapMean)) : 0.0;
                double tenen = count > 0 ? tenenSum / count : 0.0;
                float noiseSigma = 3.5f;
                if (absLaps.size() > 16) {
                    java.util.Collections.sort(absLaps);
                    float q = absLaps.get((int) (absLaps.size() * 0.35f));
                    noiseSigma = Math.max(2.0f, Math.min(20.0f, q * 0.85f));
                }

                FrameProxy fp = new FrameProxy();
                fp.w = w;
                fp.h = h;
                fp.luma = luma;
                fp.mean = mean;
                fp.std = std;
                fp.sharpness = tenen * 0.6 + lapVar * 0.4;
                fp.noiseSigma = noiseSigma;
                return fp;
            } catch (Exception e) {
                return null;
            } finally {
                if (bmp != null && !bmp.isRecycled()) bmp.recycle();
            }
        }

        private double scoreJpegSharpness(byte[] jpegBytes) {
            FrameProxy fp = analyzeFrameProxy(jpegBytes);
            return fp != null ? fp.sharpness : 0.0;
        }

        private float[] downsampleLuma(float[] src, int w, int h, int[] outSize) {
            int nw = Math.max(8, w >> 1);
            int nh = Math.max(8, h >> 1);
            outSize[0] = nw;
            outSize[1] = nh;
            float[] out = new float[nw * nh];
            for (int y = 0; y < nh; y++) {
                int sy = Math.min(h - 2, y * 2);
                for (int x = 0; x < nw; x++) {
                    int sx = Math.min(w - 2, x * 2);
                    int i = sy * w + sx;
                    out[y * nw + x] = (src[i] + src[i + 1] + src[i + w] + src[i + w + 1]) * 0.25f;
                }
            }
            return out;
        }

        private int[] findBestShift(float[] ref, float[] mov, int w, int h, int cdx, int cdy, int radius) {
            int x0 = Math.max(2, (int) (w * 0.14f));
            int x1 = Math.min(w - 2, (int) (w * 0.86f));
            int y0 = Math.max(2, (int) (h * 0.14f));
            int y1 = Math.min(h - 2, (int) (h * 0.86f));
            int bestDx = cdx;
            int bestDy = cdy;
            float bestErr = Float.MAX_VALUE;
            for (int dy = cdy - radius; dy <= cdy + radius; dy++) {
                for (int dx = cdx - radius; dx <= cdx + radius; dx++) {
                    float err = 0f;
                    int count = 0;
                    for (int y = y0; y < y1; y += 2) {
                        int my = y + dy;
                        if (my < 1 || my >= h - 1) continue;
                        int rRow = y * w;
                        int mRow = my * w;
                        for (int x = x0; x < x1; x += 2) {
                            int mx = x + dx;
                            if (mx < 1 || mx >= w - 1) continue;
                            err += Math.abs(ref[rRow + x] - mov[mRow + mx]);
                            count++;
                        }
                    }
                    if (count > 24) {
                        float avg = err / count;
                        if (avg < bestErr) {
                            bestErr = avg;
                            bestDx = dx;
                            bestDy = dy;
                        }
                    }
                }
            }
            return new int[] { bestDx, bestDy };
        }

        private float[] normalizeLuma(float[] src, float mean, float std) {
            float[] out = new float[src.length];
            float inv = 1f / Math.max(4f, std);
            for (int i = 0; i < src.length; i++) {
                out[i] = (src[i] - mean) * inv;
            }
            return out;
        }

        private int[] estimateFullShift(FrameProxy ref, FrameProxy mov, int fullW, int fullH, boolean gainNormalize) {
            if (ref == null || mov == null || ref.w != mov.w || ref.h != mov.h) {
                return new int[] { 0, 0 };
            }
            float[] rArr = gainNormalize ? normalizeLuma(ref.luma, ref.mean, ref.std) : ref.luma;
            float[] mArr = gainNormalize ? normalizeLuma(mov.luma, mov.mean, mov.std) : mov.luma;
            int[] rHalfSize = new int[2];
            int[] mHalfSize = new int[2];
            float[] rHalf = downsampleLuma(rArr, ref.w, ref.h, rHalfSize);
            float[] mHalf = downsampleLuma(mArr, mov.w, mov.h, mHalfSize);
            int[] coarse = findBestShift(rHalf, mHalf, rHalfSize[0], rHalfSize[1], 0, 0, 6);
            int[] fine = findBestShift(rArr, mArr, ref.w, ref.h, coarse[0] * 2, coarse[1] * 2, 2);
            int dxFull = Math.round(fine[0] * ((float) fullW / Math.max(1, ref.w)));
            int dyFull = Math.round(fine[1] * ((float) fullH / Math.max(1, ref.h)));
            int maxShiftX = Math.max(4, Math.min(280, fullW / 12));
            int maxShiftY = Math.max(4, Math.min(280, fullH / 12));
            dxFull = Math.max(-maxShiftX, Math.min(maxShiftX, dxFull));
            dyFull = Math.max(-maxShiftY, Math.min(maxShiftY, dyFull));
            return new int[] { dxFull, dyFull };
        }

        /** Fast full-res shift refinement directly on in-memory pixel arrays (zero extra JPEG decode). */
        private int[] refineShiftInMemory(int[] refPx, int[] movPx, int w, int h, int estDx, int estDy, boolean gainNormalize, float refMean, float movMean) {
            int pSize = Math.min(128, Math.min(w, h) / 4);
            if (pSize < 32) return new int[] { estDx, estDy };
            int cx = (w - pSize) / 2;
            int cy = (h - pSize) / 2;
            int rad = 2;
            int step = Math.max(2, pSize / 32);
            float gain = (gainNormalize && movMean > 8f) ? (refMean / movMean) : 1f;
            int bestDx = estDx, bestDy = estDy;
            float bestErr = Float.MAX_VALUE;
            for (int dy = -rad; dy <= rad; dy++) {
                for (int dx = -rad; dx <= rad; dx++) {
                    float err = 0f;
                    int cnt = 0;
                    for (int py = 0; py < pSize; py += step) {
                        int ry = cy + py;
                        int my = ry + estDy + dy;
                        if (my < 0 || my >= h) continue;
                        int rRow = ry * w;
                        int mRow = my * w;
                        for (int px = 0; px < pSize; px += step) {
                            int rx = cx + px;
                            int mx = rx + estDx + dx;
                            if (mx < 0 || mx >= w) continue;
                            int rc = refPx[rRow + rx];
                            int mc = movPx[mRow + mx];
                            float ryv = 0.299f * ((rc >> 16) & 255) + 0.587f * ((rc >> 8) & 255) + 0.114f * (rc & 255);
                            float myv = (0.299f * ((mc >> 16) & 255) + 0.587f * ((mc >> 8) & 255) + 0.114f * (mc & 255)) * gain;
                            err += Math.abs(ryv - myv);
                            cnt++;
                        }
                    }
                    if (cnt > 24) {
                        float avg = err / cnt;
                        if (avg < bestErr) {
                            bestErr = avg;
                            bestDx = estDx + dx;
                            bestDy = estDy + dy;
                        }
                    }
                }
            }
            return new int[] { bestDx, bestDy };
        }

        /** Crops a full-res pixel buffer to match the exact selected aspect ratio (zero copy when "full"). */
        private int[] computeAspectCropRect(int w, int h, String ratio) {
            if (ratio == null || "full".equals(ratio) || ratio.isEmpty()) {
                return new int[]{0, 0, w, h};
            }
            float target;
            if ("4:3".equals(ratio)) target = 4f / 3f;
            else if ("3:2".equals(ratio)) target = 3f / 2f;
            else if ("16:9".equals(ratio)) target = 16f / 9f;
            else if ("1:1".equals(ratio)) target = 1f;
            else return new int[]{0, 0, w, h};
            float desired = (h > w) ? (1f / target) : target;
            float cur = (float) w / Math.max(1, h);
            if (Math.abs(cur - desired) < 0.01f) {
                return new int[]{0, 0, w, h};
            }
            int cw = w;
            int ch = h;
            if (cur > desired) cw = Math.max(16, Math.round(h * desired));
            else ch = Math.max(16, Math.round(w / desired));
            int sx = Math.max(0, (w - cw) / 2);
            int sy = Math.max(0, (h - ch) / 2);
            return new int[]{sx, sy, cw, ch};
        }

        private int[] cropPixelsToAspect(int[] src, int w, int h, String ratio, int[] outWH) {
            int[] cr = computeAspectCropRect(w, h, ratio);
            int sx = cr[0], sy = cr[1], cw = cr[2], ch = cr[3];
            outWH[0] = cw;
            outWH[1] = ch;
            if (sx == 0 && sy == 0 && cw == w && ch == h) {
                return src;
            }
            int[] dst = new int[cw * ch];
            for (int y = 0; y < ch; y++) {
                System.arraycopy(src, (sy + y) * w + sx, dst, y * cw, cw);
            }
            return dst;
        }

        /** Luma-only dual-radius (r=1 fine detail + r=3 clarity), noise-cored, halo-clamped Sabre sharpening. */
        private void sharpenStripLumaInPlace(final int[] buf, final int w, final int h, final float strength) {
            if (strength <= 0.01f || w < 8 || h < 8) return;
            final float[] luma = new float[w * h];
            runRowParallel(h, new RowTask() {
                @Override
                public void run(int yStart, int yEnd) {
                    for (int y = yStart; y < yEnd; y++) {
                        int row = y * w;
                        for (int x = 0; x < w; x++) {
                            int c = buf[row + x];
                            luma[row + x] = 0.299f * ((c >> 16) & 255) + 0.587f * ((c >> 8) & 255) + 0.114f * (c & 255);
                        }
                    }
                }
            });
            final int innerRows = h - 2;
            final int w3 = w * 3;
            final float clarityGain = strength * 0.30f;
            runRowParallel(innerRows, new RowTask() {
                @Override
                public void run(int rStart, int rEnd) {
                    int y0 = rStart + 1;
                    int y1 = rEnd + 1;
                    for (int y = y0; y < y1; y++) {
                        int row = y * w;
                        boolean canWide = (y >= 3 && y < h - 3);
                        for (int x = 1; x < w - 1; x++) {
                            int idx = row + x;
                            float yc = luma[idx];
                            float blur =
                                (luma[idx - w] + luma[idx + w] + luma[idx - 1] + luma[idx + 1]) * 0.15f +
                                (luma[idx - w - 1] + luma[idx - w + 1] + luma[idx + w - 1] + luma[idx + w + 1]) * 0.05f +
                                yc * 0.20f;
                            float detail = yc - blur;
                            float absD = detail >= 0f ? detail : -detail;
                            float thresh = yc < 55f ? 2.6f : 1.1f;
                            float delta = 0f;
                            if (absD > thresh) {
                                float cored = detail > 0f ? (detail - thresh) : (detail + thresh);
                                delta = (cored / (1f + absD * 0.036f)) * strength;
                            }
                            if (canWide && x >= 3 && x < w - 3) {
                                float blurWide =
                                    (luma[idx - w3] + luma[idx + w3] + luma[idx - 3] + luma[idx + 3]) * 0.16f +
                                    (luma[idx - w3 - 3] + luma[idx - w3 + 3] + luma[idx + w3 - 3] + luma[idx + w3 + 3]) * 0.09f;
                                float cl = yc - blurWide;
                                float absCl = cl >= 0f ? cl : -cl;
                                if (absCl > 2.4f) {
                                    float clCored = cl > 0f ? (cl - 2.4f) : (cl + 2.4f);
                                    delta += (clCored / (1f + absCl * 0.045f)) * clarityGain;
                                }
                            }
                            if (delta == 0f) continue;
                            if (delta > 34f) delta = 34f;
                            else if (delta < -34f) delta = -34f;
                            int c = buf[idx];
                            int nr = clampByte(((c >> 16) & 255) + delta);
                            int ng = clampByte(((c >> 8) & 255) + delta);
                            int nb = clampByte((c & 255) + delta);
                            buf[idx] = 0xFF000000 | (nr << 16) | (ng << 8) | nb;
                        }
                    }
                }
            });
        }

        /** Stronger 8-neighbor edge-preserving chroma + shadow luma denoising (multi-threaded). */
        private void cleanShadowChromaInPlace(final int[] buf, final int w, final int h) {
            if (w < 3 || h < 3) return;
            final int[] copy = buf.clone();
            runRowParallel(h - 2, new RowTask() {
                @Override
                public void run(int rStart, int rEnd) {
                    int y0 = rStart + 1;
                    int y1 = rEnd + 1;
                    for (int y = y0; y < y1; y++) {
                        int row = y * w;
                        for (int x = 1; x < w - 1; x++) {
                            int idx = row + x;
                            int c = copy[idx];
                            int cr0 = (c >> 16) & 255, cg0 = (c >> 8) & 255, cb0 = c & 255;
                            float yc = 0.299f * cr0 + 0.587f * cg0 + 0.114f * cb0;
                            float chromaMix = yc < 175f ? (0.36f + (1f - yc / 175f) * 0.44f) : 0.24f;
                            float lumaMix = yc < 130f ? ((1f - yc / 130f) * 0.44f) : 0.14f;
                            float cbC = cb0 - yc;
                            float crC = cr0 - yc;
                            float yS = yc, wy = 1f;
                            float cbS = cbC, crS = crC, wc = 1f;
                            for (int k = 0; k < 8; k++) {
                                int ni;
                                float sp;
                                if (k == 0) { ni = idx - 1; sp = 1f; }
                                else if (k == 1) { ni = idx + 1; sp = 1f; }
                                else if (k == 2) { ni = idx - w; sp = 1f; }
                                else if (k == 3) { ni = idx + w; sp = 1f; }
                                else if (k == 4) { ni = idx - w - 1; sp = 0.65f; }
                                else if (k == 5) { ni = idx - w + 1; sp = 0.65f; }
                                else if (k == 6) { ni = idx + w - 1; sp = 0.65f; }
                                else { ni = idx + w + 1; sp = 0.65f; }
                                int nc = copy[ni];
                                int nr0 = (nc >> 16) & 255, ng0 = (nc >> 8) & 255, nb0 = nc & 255;
                                float ny = 0.299f * nr0 + 0.587f * ng0 + 0.114f * nb0;
                                float dy = Math.abs(ny - yc);
                                if (dy < 40f) {
                                    float nw = (1f - dy * 0.025f) * sp;
                                    cbS += (nb0 - ny) * nw;
                                    crS += (nr0 - ny) * nw;
                                    wc += nw;
                                }
                                if (dy < 20f) {
                                    float nl = (1f - dy * 0.05f) * sp;
                                    yS += ny * nl;
                                    wy += nl;
                                }
                            }
                            float nY = yc + (yS / wy - yc) * lumaMix;
                            float ncb = cbC + (cbS / wc - cbC) * chromaMix;
                            float ncr = crC + (crS / wc - crC) * chromaMix;
                            int nr = clampByte(nY + ncr);
                            int nb = clampByte(nY + ncb);
                            int ng = clampByte((nY - 0.299f * nr - 0.114f * nb) * 1.7035775f);
                            buf[idx] = 0xFF000000 | (nr << 16) | (ng << 8) | nb;
                        }
                    }
                }
            });
        }

        /** Writes full-resolution strips into ARGB Bitmap (batched setPixels) or NV21 buffer (zero downscaling). */
        private static class FullResStripWriter {
            final int w;
            final int h;
            final boolean flipX;
            final boolean flipY;
            Bitmap bitmap;
            byte[] nv21;

            FullResStripWriter(int w, int h, boolean mirrorSelfie, int rotDeg) {
                this.w = w;
                this.h = h;
                this.flipX = mirrorSelfie && (rotDeg == 0 || rotDeg == 180);
                this.flipY = mirrorSelfie && (rotDeg == 90 || rotDeg == 270);
                try {
                    this.bitmap = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888);
                } catch (OutOfMemoryError oom) {
                    int uvH = (h + 1) / 2;
                    int uvW = (w + 1) / 2;
                    this.nv21 = new byte[w * h + uvW * uvH * 2];
                }
            }

            /** Single batched JNI call per strip instead of thousands of per-row setPixels calls. */
            void writeStrip(int srcY0, int[] srcBuf, int srcOffsetRow, int stripRows) {
                if (stripRows <= 0) return;
                if (bitmap != null) {
                    if (!flipX && !flipY) {
                        bitmap.setPixels(srcBuf, srcOffsetRow * w, w, 0, srcY0, w, stripRows);
                    } else {
                        int[] out = new int[w * stripRows];
                        for (int r = 0; r < stripRows; r++) {
                            int sRow = (srcOffsetRow + (flipY ? (stripRows - 1 - r) : r)) * w;
                            int dRow = r * w;
                            if (flipX) {
                                for (int x = 0; x < w; x++) out[dRow + x] = srcBuf[sRow + (w - 1 - x)];
                            } else {
                                System.arraycopy(srcBuf, sRow, out, dRow, w);
                            }
                        }
                        int dstY = flipY ? (h - srcY0 - stripRows) : srcY0;
                        bitmap.setPixels(out, 0, w, 0, dstY, w, stripRows);
                    }
                } else if (nv21 != null) {
                    int uvStride = ((w + 1) / 2) * 2;
                    int ySize = w * h;
                    for (int r = 0; r < stripRows; r++) {
                        int srcY = srcY0 + r;
                        int dstY = flipY ? (h - 1 - srcY) : srcY;
                        if (dstY < 0 || dstY >= h) continue;
                        int sRow = (srcOffsetRow + r) * w;
                        int yOff = dstY * w;
                        int uvOff = ySize + (dstY >> 1) * uvStride;
                        for (int x = 0; x < w; x++) {
                            int c = srcBuf[sRow + (flipX ? (w - 1 - x) : x)];
                            int rv = (c >> 16) & 255;
                            int gv = (c >> 8) & 255;
                            int bv = c & 255;
                            int y = ((66 * rv + 129 * gv + 25 * bv + 128) >> 8) + 16;
                            nv21[yOff + x] = (byte) (y < 0 ? 0 : (y > 255 ? 255 : y));
                            if ((dstY & 1) == 0 && (x & 1) == 0) {
                                int v = ((112 * rv - 94 * gv - 18 * bv + 128) >> 8) + 128;
                                int u = ((-38 * rv - 74 * gv + 112 * bv + 128) >> 8) + 128;
                                int idx = uvOff + x;
                                if (idx + 1 < nv21.length) {
                                    nv21[idx] = (byte) (v < 0 ? 0 : (v > 255 ? 255 : v));
                                    nv21[idx + 1] = (byte) (u < 0 ? 0 : (u > 255 ? 255 : u));
                                }
                            }
                        }
                    }
                }
            }

            byte[] compressJpeg(int quality) {
                ByteArrayOutputStream baos = new ByteArrayOutputStream();
                if (bitmap != null) {
                    bitmap.compress(Bitmap.CompressFormat.JPEG, quality, baos);
                } else if (nv21 != null) {
                    YuvImage yuv = new YuvImage(nv21, ImageFormat.NV21, w, h, null);
                    yuv.compressToJpeg(new Rect(0, 0, w, h), quality, baos);
                }
                return baos.toByteArray();
            }

            void recycle() {
                if (bitmap != null && !bitmap.isRecycled()) bitmap.recycle();
                bitmap = null;
                nv21 = null;
            }
        }

        /** Estimates safe available Java heap for single-pass in-memory burst decode. */
        private boolean canDecodeBurstInMemory(int w, int h, int n) {
            long maxMem = Runtime.getRuntime().maxMemory();
            long usedMem = Runtime.getRuntime().totalMemory() - Runtime.getRuntime().freeMemory();
            long avail = Math.max(0L, maxMem - usedMem);
            // Each frame int[] = w*h*4 bytes; leave room for output bitmap + fusion buffers
            long needed = (long) w * (long) h * 4L * (n + 3L);
            return needed < (long) (avail * 0.62);
        }

        private int[] decodeFullPixelsOnce(byte[] jpegBytes) {
            BitmapFactory.Options opts = new BitmapFactory.Options();
            opts.inPreferredConfig = Bitmap.Config.ARGB_8888;
            opts.inMutable = false;
            Bitmap bmp = BitmapFactory.decodeByteArray(jpegBytes, 0, jpegBytes.length, opts);
            if (bmp == null) return null;
            int w = bmp.getWidth();
            int h = bmp.getHeight();
            int[] px = new int[w * h];
            bmp.getPixels(px, 0, w, 0, 0, w, h);
            bmp.recycle();
            return px;
        }

        /**
         * Fast full-resolution GCam HDR+-style Mertens exposure fusion.
         * Decodes each JPEG EXACTLY ONCE when heap allows; falls back to large strips (2-4 total)
         * on ultra-high-res 50-108MP bursts. Multi-threaded + LUT accelerated.
         */
        private byte[] mergeHdrFrames(List<byte[]> frames, boolean applyDetail, boolean mirrorSelfie) throws Exception {
            return mergeHdrFrames(frames, applyDetail, mirrorSelfie, -1);
        }

        private byte[] mergeHdrFrames(List<byte[]> frames, boolean applyDetail, boolean mirrorSelfie, int forcedRefIdx) throws Exception {
            int n = frames.size();
            if (n == 0) throw new Exception("No valid HDR frames");
            if (n == 1) return processSingleJpegBytes(frames.get(0), applyDetail, mirrorSelfie);

            List<FrameProxy> proxies = new ArrayList<>(n);
            int refIdx = 0;
            double bestAnchor = -1.0;
            for (int i = 0; i < n; i++) {
                FrameProxy fp = analyzeFrameProxy(frames.get(i));
                proxies.add(fp);
                if (forcedRefIdx < 0 && fp != null) {
                    double expScore = Math.exp(-Math.pow((fp.mean - 122.0) / 68.0, 2.0));
                    double score = fp.sharpness * (0.35 + 0.65 * expScore);
                    if (score > bestAnchor) {
                        bestAnchor = score;
                        refIdx = i;
                    }
                }
            }
            if (forcedRefIdx >= 0 && forcedRefIdx < n) {
                refIdx = forcedRefIdx;
            }

            int oriTag = readExifOrientation(frames.get(refIdx));
            int rotDeg = rotationDegreesFromExif(oriTag);
            BitmapFactory.Options bOpts = new BitmapFactory.Options();
            bOpts.inJustDecodeBounds = true;
            int w = Integer.MAX_VALUE;
            int h = Integer.MAX_VALUE;
            for (int i = 0; i < n; i++) {
                BitmapFactory.decodeByteArray(frames.get(i), 0, frames.get(i).length, bOpts);
                w = Math.min(w, bOpts.outWidth);
                h = Math.min(h, bOpts.outHeight);
            }
            if (w <= 0 || h <= 0) throw new Exception("Invalid HDR dimensions");

            final int fw = w;
            final int fh = h;
            final float sharpenStrength = applyDetail ? 0.72f : 0.42f;
            FullResStripWriter writer = null;
            final boolean useInMemory = canDecodeBurstInMemory(fw, fh, n);

            if (useInMemory) {
                int[][] framePx = null;
                try {
                    framePx = new int[n][];
                    for (int i = 0; i < n; i++) {
                        framePx[i] = decodeFullPixelsOnce(frames.get(i));
                    }
                    final int[][] allPx = framePx;
                    final int refI = refIdx;
                    final int[][] shifts = new int[n][2];
                    final float[] linGains = new float[n];
                    FrameProxy refProxy = proxies.get(refIdx);
                    for (int i = 0; i < n; i++) {
                        if (i == refIdx || allPx[i] == null || allPx[refIdx] == null) {
                            linGains[i] = 1f;
                            continue;
                        }
                        int[] est = estimateFullShift(refProxy, proxies.get(i), fw, fh, true);
                        shifts[i] = refineShiftInMemory(
                            allPx[refIdx], allPx[i], fw, fh, est[0], est[1], true,
                            refProxy != null ? refProxy.mean : 128f,
                            proxies.get(i) != null ? proxies.get(i).mean : 128f
                        );
                        // Measure linear exposure ratio from overlapping unclipped midtones
                        int step = Math.max(4, Math.min(fw, fh) / 64);
                        double rSum = 0.0, cSum = 0.0;
                        int cnt = 0;
                        int[] rArr = allPx[refIdx];
                        int[] cArr = allPx[i];
                        int sdx = shifts[i][0], sdy = shifts[i][1];
                        for (int sy = step; sy < fh - step; sy += step) {
                            int my = sy + sdy;
                            if (my < 0 || my >= fh) continue;
                            for (int sx = step; sx < fw - step; sx += step) {
                                int mx = sx + sdx;
                                if (mx < 0 || mx >= fw) continue;
                                int rc = rArr[sy * fw + sx];
                                int cc = cArr[my * fw + mx];
                                int rr0 = (rc >> 16) & 255, rg0 = (rc >> 8) & 255, rb0 = rc & 255;
                                int cr0 = (cc >> 16) & 255, cg0 = (cc >> 8) & 255, cb0 = cc & 255;
                                int rM = Math.max(rr0, Math.max(rg0, rb0)), rm = Math.min(rr0, Math.min(rg0, rb0));
                                int cM = Math.max(cr0, Math.max(cg0, cb0)), cm = Math.min(cr0, Math.min(cg0, cb0));
                                if (rM < 232 && rm > 14 && cM < 232 && cm > 14) {
                                    float rl = 0.2126f * SRGB_TO_LIN[rr0] + 0.7152f * SRGB_TO_LIN[rg0] + 0.0722f * SRGB_TO_LIN[rb0];
                                    float cl = 0.2126f * SRGB_TO_LIN[cr0] + 0.7152f * SRGB_TO_LIN[cg0] + 0.0722f * SRGB_TO_LIN[cb0];
                                    if (rl > 0.015f && cl > 0.015f) {
                                        rSum += rl;
                                        cSum += cl;
                                        cnt++;
                                    }
                                }
                            }
                        }
                        if (cnt >= 16 && cSum > 1e-4) {
                            linGains[i] = Math.max(0.08f, Math.min(12.0f, (float) (rSum / cSum)));
                        } else {
                            FrameProxy fp = proxies.get(i);
                            float rLin = (float) Math.pow(Math.max(8f, refProxy != null ? refProxy.mean : 128f) / 255f, 2.2);
                            float fLin = (float) Math.pow(Math.max(8f, fp != null ? fp.mean : 128f) / 255f, 2.2);
                            linGains[i] = Math.max(0.08f, Math.min(12.0f, rLin / Math.max(1e-4f, fLin)));
                        }
                    }

                    final int[] merged = new int[fw * fh];
                    final int frameCount = n;
                    runRowParallel(fh, new RowTask() {
                        @Override
                        public void run(int y0, int y1) {
                            int[] rPx = allPx[refI];
                            for (int y = y0; y < y1; y++) {
                                int outRow = y * fw;
                                for (int x = 0; x < fw; x++) {
                                    int rc0 = rPx != null ? rPx[outRow + x] : 0;
                                    int refR = (rc0 >> 16) & 255;
                                    int refG = (rc0 >> 8) & 255;
                                    int refB = rc0 & 255;
                                    int refMax = refR > refG ? (refR > refB ? refR : refB) : (refG > refB ? refG : refB);
                                    int refMin = refR < refG ? (refR < refB ? refR : refB) : (refG < refB ? refG : refB);
                                    float refLinLum = 0.2126f * SRGB_TO_LIN[refR] + 0.7152f * SRGB_TO_LIN[refG] + 0.0722f * SRGB_TO_LIN[refB];

                                    float rSum = 0f, gSum = 0f, bSum = 0f, wSum = 0f;
                                    for (int i = 0; i < frameCount; i++) {
                                        int[] spx = allPx[i];
                                        if (spx == null) continue;
                                        int my = y + shifts[i][1];
                                        int mx = x + shifts[i][0];
                                        if (my < 0 || my >= fh || mx < 0 || mx >= fw) continue;
                                        int mRow = my * fw;
                                        int c = spx[mRow + mx];
                                        int rv = (c >> 16) & 255;
                                        int gv = (c >> 8) & 255;
                                        int bv = c & 255;
                                        int sMax = rv > gv ? (rv > bv ? rv : bv) : (gv > bv ? gv : bv);
                                        int sMin = rv < gv ? (rv < bv ? rv : bv) : (gv < bv ? gv : bv);

                                        float rLin = SRGB_TO_LIN[rv];
                                        float gLin = SRGB_TO_LIN[gv];
                                        float bLin = SRGB_TO_LIN[bv];
                                        float lumLin = 0.2126f * rLin + 0.7152f * gLin + 0.0722f * bLin;
                                        float gain = linGains[i];

                                        boolean isAnchor = (i == refI);
                                        float wt = 0f;
                                        if (isAnchor) {
                                            float clipFade = refMax >= 232 ? Math.max(0.05f, 1f - (refMax - 232f) / 22f) : 1.0f;
                                            float crushFade = (refMin <= 10 && refLinLum < 0.008f) ? 0.45f : 1.0f;
                                            wt = 2.4f * clipFade * crushFade;
                                        } else if (refMax < 238 && refMin > 12) {
                                            float normLum = lumLin * gain;
                                            float relDiff = Math.abs(normLum - refLinLum) / Math.max(0.04f, refLinLum);
                                            if (relDiff > 0.65f) continue;
                                            float ghostFade = relDiff > 0.25f ? Math.max(0.05f, 1f - (relDiff - 0.25f) / 0.40f) : 1.0f;
                                            int mL = mx > 1 ? spx[mRow + mx - 2] : c;
                                            int mR = mx < fw - 2 ? spx[mRow + mx + 2] : c;
                                            int mU = my > 1 ? spx[(my - 2) * fw + mx] : c;
                                            int mD = my < fh - 2 ? spx[(my + 2) * fw + mx] : c;
                                            float lL = 0.299f * ((mL >> 16) & 255) + 0.587f * ((mL >> 8) & 255) + 0.114f * (mL & 255);
                                            float lR = 0.299f * ((mR >> 16) & 255) + 0.587f * ((mR >> 8) & 255) + 0.114f * (mR & 255);
                                            float lU = 0.299f * ((mU >> 16) & 255) + 0.587f * ((mU >> 8) & 255) + 0.114f * (mU & 255);
                                            float lD = 0.299f * ((mD >> 16) & 255) + 0.587f * ((mD >> 8) & 255) + 0.114f * (mD & 255);
                                            float contrastW = 0.45f + (Math.abs(lR - lL) + Math.abs(lD - lU)) * 0.00313725f;
                                            int lumIdx = (int) (0.2126f * rv + 0.7152f * gv + 0.0722f * bv);
                                            float wellExp = WELL_EXP_LUT[lumIdx > 255 ? 255 : lumIdx];
                                            wt = wellExp * contrastW * ghostFade * 0.95f;
                                        } else if (refMax >= 232) {
                                            if (gain > 1.25f && sMax < 246) {
                                                float headroom = Math.min(1f, (250f - sMax) / 40f);
                                                float satBonus = 1f + ((sMax - sMin) / 255f) * 0.75f;
                                                wt = 3.8f * headroom * satBonus;
                                            } else if (sMax < 242) {
                                                wt = 1.6f;
                                            } else {
                                                wt = 0.05f;
                                            }
                                        } else {
                                            if (gain < 0.80f && sMax < 238 && sMin > 2) {
                                                float cleanFade = Math.min(1f, sMax / 45f);
                                                wt = 1.85f * cleanFade;
                                            } else {
                                                wt = 0.45f;
                                            }
                                        }
                                        if (wt <= 0.001f) continue;
                                        rSum += (rLin * gain) * wt;
                                        gSum += (gLin * gain) * wt;
                                        bSum += (bLin * gain) * wt;
                                        wSum += wt;
                                    }
                                    float rL, gL, bL;
                                    if (wSum > 0.0001f) {
                                        float inv = 1f / wSum;
                                        rL = rSum * inv;
                                        gL = gSum * inv;
                                        bL = bSum * inv;
                                    } else {
                                        rL = SRGB_TO_LIN[refR];
                                        gL = SRGB_TO_LIN[refG];
                                        bL = SRGB_TO_LIN[refB];
                                    }
                                    merged[outRow + x] = packToneMappedHdrPixel(rL, gL, bL);
                                }
                            }
                        }
                    });

                    framePx = null; // free burst frames before allocating output writer
                    sharpenStripLumaInPlace(merged, fw, fh, sharpenStrength);
                    int[] outWH = new int[2];
                    int[] cropped = cropPixelsToAspect(merged, fw, fh, curAspectRatio, outWH);
                    writer = new FullResStripWriter(outWH[0], outWH[1], mirrorSelfie, rotDeg);
                    writer.writeStrip(0, cropped, 0, outWH[1]);
                    byte[] rawOut = writer.compressJpeg(99);
                    return copyExifTags(frames.get(refIdx), rawOut, oriTag);
                } catch (OutOfMemoryError oom) {
                    framePx = null;
                    if (writer != null) { writer.recycle(); writer = null; }
                    // Fall through cleanly to large-strip decoder below
                }
            }

            // Large-strip fallback for 50-108MP bursts (only 2-4 strips total, 100% full resolution)
            BitmapRegionDecoder[] decoders = new BitmapRegionDecoder[n];
            try {
                for (int i = 0; i < n; i++) {
                    decoders[i] = BitmapRegionDecoder.newInstance(frames.get(i), 0, frames.get(i).length, false);
                }
                int[][] shifts = new int[n][2];
                final float[] stripLinGains = new float[n];
                FrameProxy refProxy = proxies.get(refIdx);
                for (int i = 0; i < n; i++) {
                    if (i == refIdx) {
                        stripLinGains[i] = 1f;
                        continue;
                    }
                    shifts[i] = estimateFullShift(refProxy, proxies.get(i), fw, fh, true);
                    FrameProxy fp = proxies.get(i);
                    float rLin = (float) Math.pow(Math.max(8f, refProxy != null ? refProxy.mean : 128f) / 255f, 2.2);
                    float fLin = (float) Math.pow(Math.max(8f, fp != null ? fp.mean : 128f) / 255f, 2.2);
                    stripLinGains[i] = Math.max(0.08f, Math.min(12.0f, rLin / Math.max(1e-4f, fLin)));
                }

                final int[] cr = computeAspectCropRect(fw, fh, curAspectRatio);
                final int cropX = cr[0], cropY = cr[1], cropW = cr[2], cropH = cr[3];
                final boolean needsCrop = (cropX != 0 || cropY != 0 || cropW != fw || cropH != fh);
                writer = new FullResStripWriter(cropW, cropH, mirrorSelfie, rotDeg);
                final int stripH = Math.max(1024, (fh + 2) / 3);
                final int pad = 3;
                BitmapFactory.Options opts = new BitmapFactory.Options();
                opts.inPreferredConfig = Bitmap.Config.ARGB_8888;

                for (int y0 = cropY; y0 < cropY + cropH; y0 += stripH) {
                    int y1 = Math.min(cropY + cropH, y0 + stripH);
                    int py0 = Math.max(0, y0 - pad);
                    int py1 = Math.min(fh, y1 + pad);
                    final int ph = py1 - py0;
                    final int nPx = fw * ph;

                    final float[] rAcc = new float[nPx];
                    final float[] gAcc = new float[nPx];
                    final float[] bAcc = new float[nPx];
                    final float[] wAcc = new float[nPx];

                    // Decode anchor strip first so every other bracket frame does ghost rejection & highlight recovery against it
                    int[] refStripPx = null;
                    int refSW = 0, refSH = 0;
                    Bitmap refStrip = decoders[refIdx].decodeRegion(new Rect(0, py0, fw, py1), opts);
                    if (refStrip != null) {
                        refSW = refStrip.getWidth();
                        refSH = refStrip.getHeight();
                        refStripPx = new int[refSW * refSH];
                        refStrip.getPixels(refStripPx, 0, refSW, 0, 0, refSW, refSH);
                        refStrip.recycle();
                    }
                    final int[] fRefPx = refStripPx;
                    final int fRefSW = refSW;
                    final int fRefSH = refSH;

                    for (int i = 0; i < n; i++) {
                        final int dx = shifts[i][0];
                        final int dy = shifts[i][1];
                        final int rl = Math.max(0, dx);
                        final int rt = Math.max(0, py0 + dy);
                        final int rr = Math.min(fw, fw + dx);
                        final int rb = Math.min(fh, py1 + dy);
                        if (rr <= rl || rb <= rt) continue;

                        final int[] spx;
                        final int sw;
                        final int sh;
                        if (i == refIdx && fRefPx != null) {
                            spx = fRefPx;
                            sw = fRefSW;
                            sh = fRefSH;
                        } else {
                            Bitmap strip = decoders[i].decodeRegion(new Rect(rl, rt, rr, rb), opts);
                            if (strip == null) continue;
                            sw = strip.getWidth();
                            sh = strip.getHeight();
                            spx = new int[sw * sh];
                            strip.getPixels(spx, 0, sw, 0, 0, sw, sh);
                            strip.recycle();
                        }

                        final int fPy0 = py0;
                        final boolean isAnchor = (i == refIdx);
                        final float gain = stripLinGains[i];
                        runRowParallel(ph, new RowTask() {
                            @Override
                            public void run(int sStart, int sEnd) {
                                for (int sy = sStart; sy < sEnd; sy++) {
                                    int my = (fPy0 + sy + dy) - rt;
                                    if (my < 0 || my >= sh) continue;
                                    int mRow = my * sw;
                                    int oRow = sy * fw;
                                    int rRow = (sy < fRefSH) ? sy * fRefSW : -1;
                                    for (int sx = 0; sx < fw; sx++) {
                                        int mx = (sx + dx) - rl;
                                        if (mx < 0 || mx >= sw) continue;
                                        int c = spx[mRow + mx];
                                        int rv = (c >> 16) & 255;
                                        int gv = (c >> 8) & 255;
                                        int bv = c & 255;
                                        int sMax = rv > gv ? (rv > bv ? rv : bv) : (gv > bv ? gv : bv);
                                        int sMin = rv < gv ? (rv < bv ? rv : bv) : (gv < bv ? gv : bv);
                                        float rLin = SRGB_TO_LIN[rv];
                                        float gLin = SRGB_TO_LIN[gv];
                                        float bLin = SRGB_TO_LIN[bv];
                                        float lumLin = 0.2126f * rLin + 0.7152f * gLin + 0.0722f * bLin;

                                        int refR = rv, refG = gv, refB = bv;
                                        if (!isAnchor && fRefPx != null && rRow >= 0 && sx < fRefSW) {
                                            int rc0 = fRefPx[rRow + sx];
                                            refR = (rc0 >> 16) & 255;
                                            refG = (rc0 >> 8) & 255;
                                            refB = rc0 & 255;
                                        }
                                        int refMax = refR > refG ? (refR > refB ? refR : refB) : (refG > refB ? refG : refB);
                                        int refMin = refR < refG ? (refR < refB ? refR : refB) : (refG < refB ? refG : refB);
                                        float refLinLum = 0.2126f * SRGB_TO_LIN[refR] + 0.7152f * SRGB_TO_LIN[refG] + 0.0722f * SRGB_TO_LIN[refB];

                                        float wt = 0f;
                                        if (isAnchor) {
                                            float clipFade = refMax >= 232 ? Math.max(0.05f, 1f - (refMax - 232f) / 22f) : 1.0f;
                                            float crushFade = (refMin <= 10 && refLinLum < 0.008f) ? 0.45f : 1.0f;
                                            wt = 2.4f * clipFade * crushFade;
                                        } else if (refMax < 238 && refMin > 12) {
                                            float normLum = lumLin * gain;
                                            float relDiff = Math.abs(normLum - refLinLum) / Math.max(0.04f, refLinLum);
                                            if (relDiff > 0.65f) continue;
                                            float ghostFade = relDiff > 0.25f ? Math.max(0.05f, 1f - (relDiff - 0.25f) / 0.40f) : 1.0f;
                                            int lumIdx = (int) (0.2126f * rv + 0.7152f * gv + 0.0722f * bv);
                                            float wellExp = WELL_EXP_LUT[lumIdx > 255 ? 255 : lumIdx];
                                            wt = wellExp * ghostFade * 0.95f;
                                        } else if (refMax >= 232) {
                                            if (gain > 1.25f && sMax < 246) {
                                                float headroom = Math.min(1f, (250f - sMax) / 40f);
                                                float satBonus = 1f + ((sMax - sMin) / 255f) * 0.75f;
                                                wt = 3.8f * headroom * satBonus;
                                            } else if (sMax < 242) {
                                                wt = 1.6f;
                                            } else {
                                                wt = 0.05f;
                                            }
                                        } else {
                                            if (gain < 0.80f && sMax < 238 && sMin > 2) {
                                                wt = 1.85f * Math.min(1f, sMax / 45f);
                                            } else {
                                                wt = 0.45f;
                                            }
                                        }
                                        if (wt <= 0.001f) continue;
                                        int oi = oRow + sx;
                                        rAcc[oi] += (rLin * gain) * wt;
                                        gAcc[oi] += (gLin * gain) * wt;
                                        bAcc[oi] += (bLin * gain) * wt;
                                        wAcc[oi] += wt;
                                    }
                                }
                            }
                        });
                    }

                    final int[] merged = new int[nPx];
                    final int[] fallbackRef = fRefPx;
                    final int fallbackRefW = fRefSW;
                    final int fallbackRefH = fRefSH;
                    runRowParallel(ph, new RowTask() {
                        @Override
                        public void run(int sStart, int sEnd) {
                            for (int sy = sStart; sy < sEnd; sy++) {
                                int base = sy * fw;
                                for (int sx = 0; sx < fw; sx++) {
                                    int k = base + sx;
                                    float aw = wAcc[k];
                                    float rL, gL, bL;
                                    if (aw > 0.0001f) {
                                        float inv = 1f / aw;
                                        rL = rAcc[k] * inv;
                                        gL = gAcc[k] * inv;
                                        bL = bAcc[k] * inv;
                                    } else if (fallbackRef != null && sy < fallbackRefH && sx < fallbackRefW) {
                                        int rc0 = fallbackRef[sy * fallbackRefW + sx];
                                        rL = SRGB_TO_LIN[(rc0 >> 16) & 255];
                                        gL = SRGB_TO_LIN[(rc0 >> 8) & 255];
                                        bL = SRGB_TO_LIN[rc0 & 255];
                                    } else {
                                        rL = 0f; gL = 0f; bL = 0f;
                                    }
                                    merged[k] = packToneMappedHdrPixel(rL, gL, bL);
                                }
                            }
                        }
                    });

                    sharpenStripLumaInPlace(merged, fw, ph, sharpenStrength);
                    int stripRows = y1 - y0;
                    int dstY0 = y0 - cropY;
                    if (!needsCrop) {
                        writer.writeStrip(dstY0, merged, y0 - py0, stripRows);
                    } else {
                        int[] cStrip = new int[cropW * stripRows];
                        int srcStart = y0 - py0;
                        for (int r = 0; r < stripRows; r++) {
                            System.arraycopy(merged, (srcStart + r) * fw + cropX, cStrip, r * cropW, cropW);
                        }
                        writer.writeStrip(dstY0, cStrip, 0, stripRows);
                    }
                }

                byte[] rawOut = writer.compressJpeg(99);
                return copyExifTags(frames.get(refIdx), rawOut, oriTag);
            } finally {
                for (BitmapRegionDecoder d : decoders) {
                    if (d != null) try { d.recycle(); } catch (Exception ignored) {}
                }
                if (writer != null) writer.recycle();
            }
        }

        /**
         * Fast full-resolution GCam HDR+-style temporal YCbCr denoising.
         * Decodes each JPEG EXACTLY ONCE when heap allows; falls back to large strips (2-4 total)
         * on ultra-high-res 50-108MP bursts. Multi-threaded + conditional daylight chroma pass.
         */
        private byte[] mergeDenoiseFrames(List<byte[]> frames, boolean applyDetail, boolean mirrorSelfie) throws Exception {
            return mergeDenoiseFrames(frames, applyDetail, mirrorSelfie, false);
        }

        private byte[] mergeDenoiseFrames(List<byte[]> frames, boolean applyDetail, boolean mirrorSelfie, boolean isIntermediate) throws Exception {
            int n = frames.size();
            if (n == 0) throw new Exception("No valid denoise frames");
            if (n == 1) return isIntermediate ? frames.get(0) : processSingleJpegBytes(frames.get(0), applyDetail, mirrorSelfie);

            List<FrameProxy> proxies = new ArrayList<>(n);
            int refIdx = 0;
            double bestSharp = -1.0;
            for (int i = 0; i < n; i++) {
                FrameProxy fp = analyzeFrameProxy(frames.get(i));
                proxies.add(fp);
                if (fp != null && fp.sharpness > bestSharp) {
                    bestSharp = fp.sharpness;
                    refIdx = i;
                }
            }

            int oriTag = readExifOrientation(frames.get(refIdx));
            int rotDeg = isIntermediate ? 0 : rotationDegreesFromExif(oriTag);
            boolean effMirror = isIntermediate ? false : mirrorSelfie;
            FrameProxy refProxy = proxies.get(refIdx);
            final float baseSigma = Math.max(6.2f, (refProxy != null ? refProxy.noiseSigma : 4.5f) * 1.85f);
            final boolean needChromaClean = true;
            double maxSharp = Math.max(1e-3, bestSharp);

            BitmapFactory.Options bOpts = new BitmapFactory.Options();
            bOpts.inJustDecodeBounds = true;
            int w = Integer.MAX_VALUE;
            int h = Integer.MAX_VALUE;
            for (int i = 0; i < n; i++) {
                BitmapFactory.decodeByteArray(frames.get(i), 0, frames.get(i).length, bOpts);
                w = Math.min(w, bOpts.outWidth);
                h = Math.min(h, bOpts.outHeight);
            }
            if (w <= 0 || h <= 0) throw new Exception("Invalid denoise dimensions");

            final int fw = w;
            final int fh = h;
            final float sharpenStrength = isIntermediate ? 0f : (applyDetail ? 0.68f : 0.38f);
            FullResStripWriter writer = null;

            if (canDecodeBurstInMemory(fw, fh, n)) {
                int[][] framePx = null;
                try {
                    framePx = new int[n][];
                    for (int i = 0; i < n; i++) {
                        framePx[i] = decodeFullPixelsOnce(frames.get(i));
                    }
                    final int[][] allPx = framePx;
                    final int refI = refIdx;
                    final int[][] shifts = new int[n][2];
                    final float[] sharpRatios = new float[n];
                    for (int i = 0; i < n; i++) {
                        FrameProxy fp = proxies.get(i);
                        sharpRatios[i] = (i == refIdx) ? 1f : (float) Math.max(0.35, Math.min(1.0, (fp != null ? fp.sharpness : 0.0) / maxSharp));
                        if (i == refIdx || allPx[i] == null || allPx[refIdx] == null) continue;
                        int[] est = estimateFullShift(refProxy, fp, fw, fh, false);
                        shifts[i] = refineShiftInMemory(
                            allPx[refIdx], allPx[i], fw, fh, est[0], est[1], false,
                            refProxy != null ? refProxy.mean : 128f,
                            fp != null ? fp.mean : 128f
                        );
                    }

                    final int[] merged = new int[fw * fh];
                    final int frameCount = n;
                    final float sharpBaseSigma = Math.max(5.4f, (refProxy != null ? refProxy.noiseSigma : 4.0f) * 1.65f);
                    runRowParallel(fh, new RowTask() {
                        @Override
                        public void run(int y0, int y1) {
                            int[] rPx = allPx[refI];
                            if (rPx == null) return;
                            for (int y = y0; y < y1; y++) {
                                int outRow = y * fw;
                                boolean hasY = (y > 0 && y < fh - 1);
                                for (int x = 0; x < fw; x++) {
                                    int rc = rPx[outRow + x];
                                    int rr = (rc >> 16) & 255;
                                    int rg = (rc >> 8) & 255;
                                    int rb = rc & 255;
                                    float refY = 0.299f * rr + 0.587f * rg + 0.114f * rb;
                                    float refCb = rb - refY;
                                    float refCr = rr - refY;

                                    // Edge protection: preserve sharp anchor luma on textures/edges
                                    float edgeMag = 0f;
                                    if (hasY && x > 0 && x < fw - 1) {
                                        int cL = rPx[outRow + x - 1], cR = rPx[outRow + x + 1];
                                        int cU = rPx[outRow - fw + x], cD = rPx[outRow + fw + x];
                                        float yL = 0.299f * ((cL >> 16) & 255) + 0.587f * ((cL >> 8) & 255) + 0.114f * (cL & 255);
                                        float yR = 0.299f * ((cR >> 16) & 255) + 0.587f * ((cR >> 8) & 255) + 0.114f * (cR & 255);
                                        float yU = 0.299f * ((cU >> 16) & 255) + 0.587f * ((cU >> 8) & 255) + 0.114f * (cU & 255);
                                        float yD = 0.299f * ((cD >> 16) & 255) + 0.587f * ((cD >> 8) & 255) + 0.114f * (cD & 255);
                                        edgeMag = Math.abs(yR - yL) + Math.abs(yD - yU);
                                    }
                                    float edgeProtect = 1f / (1f + edgeMag * 0.032f);
                                    float lumNorm = refY * 0.00392157f;
                                    float kY = sharpBaseSigma * (0.72f + 1.15f * (1f - lumNorm));
                                    float kC = sharpBaseSigma * (2.40f + 1.80f * (1f - lumNorm));

                                    float yAcc = refY * 1.45f;
                                    float cbAcc = refCb * 1.05f;
                                    float crAcc = refCr * 1.05f;
                                    float wyAcc = 1.45f;
                                    float wcAcc = 1.05f;

                                    for (int i = 0; i < frameCount; i++) {
                                        if (i == refI) continue;
                                        int[] spx = allPx[i];
                                        if (spx == null) continue;
                                        int my = y + shifts[i][1];
                                        int mx = x + shifts[i][0];
                                        if (my < 0 || my >= fh || mx < 0 || mx >= fw) continue;
                                        int c = spx[my * fw + mx];
                                        int rv = (c >> 16) & 255;
                                        int gv = (c >> 8) & 255;
                                        int bv = c & 255;
                                        float ym = 0.299f * rv + 0.587f * gv + 0.114f * bv;
                                        float cbm = bv - ym;
                                        float crm = rv - ym;

                                        float nY = (ym - refY) / kY;
                                        float nC = (Math.abs(cbm - refCb) + Math.abs(crm - refCr)) / kC;
                                        float sr = sharpRatios[i];
                                        float wY = (nY * nY > 14f) ? 0f : ((sr * edgeProtect * 1.25f) / (1f + nY * nY * 0.95f));
                                        float wC = (nC * nC > 18f) ? 0f : ((sr * 1.55f) / (1f + nC * nC * 0.8f));

                                        yAcc += ym * wY;
                                        wyAcc += wY;
                                        cbAcc += cbm * wC;
                                        crAcc += crm * wC;
                                        wcAcc += wC;
                                    }

                                    float fy = yAcc / wyAcc;
                                    float fcb = cbAcc / wcAcc;
                                    float fcr = crAcc / wcAcc;
                                    float fr = fy + fcr;
                                    float fb = fy + fcb;
                                    float fg = (fy - 0.299f * fr - 0.114f * fb) * 1.7035775f;
                                    merged[outRow + x] = 0xFF000000 | (clampByte(fr) << 16) | (clampByte(fg) << 8) | clampByte(fb);
                                }
                            }
                        }
                    });

                    framePx = null;
                    if (needChromaClean) cleanShadowChromaInPlace(merged, fw, fh);
                    if (!isIntermediate) {
                        sharpenStripLumaInPlace(merged, fw, fh, sharpenStrength);
                        int[] outWH = new int[2];
                        int[] cropped = cropPixelsToAspect(merged, fw, fh, curAspectRatio, outWH);
                        writer = new FullResStripWriter(outWH[0], outWH[1], effMirror, rotDeg);
                        writer.writeStrip(0, cropped, 0, outWH[1]);
                    } else {
                        writer = new FullResStripWriter(fw, fh, false, 0);
                        writer.writeStrip(0, merged, 0, fh);
                    }
                    byte[] rawOut = writer.compressJpeg(99);
                    return copyExifTags(frames.get(refIdx), rawOut, oriTag);
                } catch (OutOfMemoryError oom) {
                    framePx = null;
                    if (writer != null) { writer.recycle(); writer = null; }
                    // Fall through cleanly to large-strip decoder below
                }
            }

            // Large-strip fallback for 50-108MP bursts (only 2-4 strips total, 100% full resolution)
            BitmapRegionDecoder[] decoders = new BitmapRegionDecoder[n];
            try {
                for (int i = 0; i < n; i++) {
                    decoders[i] = BitmapRegionDecoder.newInstance(frames.get(i), 0, frames.get(i).length, false);
                }
                int[][] shifts = new int[n][2];
                float[] sharpRatios = new float[n];
                for (int i = 0; i < n; i++) {
                    FrameProxy fp = proxies.get(i);
                    sharpRatios[i] = (i == refIdx) ? 1f : (float) Math.max(0.35, Math.min(1.0, (fp != null ? fp.sharpness : 0.0) / maxSharp));
                    if (i == refIdx) continue;
                    shifts[i] = estimateFullShift(refProxy, fp, fw, fh, false);
                }

                final int[] cr = isIntermediate ? new int[]{ 0, 0, fw, fh } : computeAspectCropRect(fw, fh, curAspectRatio);
                final int cropX = cr[0], cropY = cr[1], cropW = cr[2], cropH = cr[3];
                final boolean needsCrop = (!isIntermediate) && (cropX != 0 || cropY != 0 || cropW != fw || cropH != fh);
                writer = new FullResStripWriter(cropW, cropH, effMirror, rotDeg);
                final int stripH = Math.max(1024, (fh + 2) / 3);
                final int pad = 3;
                BitmapFactory.Options opts = new BitmapFactory.Options();
                opts.inPreferredConfig = Bitmap.Config.ARGB_8888;

                for (int y0 = cropY; y0 < cropY + cropH; y0 += stripH) {
                    int y1 = Math.min(cropY + cropH, y0 + stripH);
                    int py0 = Math.max(0, y0 - pad);
                    int py1 = Math.min(fh, y1 + pad);
                    final int ph = py1 - py0;
                    final int nPx = fw * ph;

                    final float[] yAcc = new float[nPx];
                    final float[] cbAcc = new float[nPx];
                    final float[] crAcc = new float[nPx];
                    final float[] wyAcc = new float[nPx];
                    final float[] wcAcc = new float[nPx];

                    Bitmap refStrip = decoders[refIdx].decodeRegion(new Rect(0, py0, fw, py1), opts);
                    if (refStrip == null) continue;
                    final int[] rpx = new int[nPx];
                    refStrip.getPixels(rpx, 0, fw, 0, 0, fw, ph);
                    refStrip.recycle();
                    runRowParallel(ph, new RowTask() {
                        @Override
                        public void run(int sStart, int sEnd) {
                            for (int sy = sStart; sy < sEnd; sy++) {
                                int base = sy * fw;
                                for (int k = base; k < base + fw; k++) {
                                    int c = rpx[k];
                                    int rv = (c >> 16) & 255;
                                    int gv = (c >> 8) & 255;
                                    int bv = c & 255;
                                    float y = 0.299f * rv + 0.587f * gv + 0.114f * bv;
                                    yAcc[k] = y;
                                    cbAcc[k] = bv - y;
                                    crAcc[k] = rv - y;
                                    wyAcc[k] = 1f;
                                    wcAcc[k] = 1f;
                                }
                            }
                        }
                    });

                    for (int i = 0; i < n; i++) {
                        if (i == refIdx) continue;
                        final int dx = shifts[i][0];
                        final int dy = shifts[i][1];
                        final int rl = Math.max(0, dx);
                        final int rt = Math.max(0, py0 + dy);
                        final int rr = Math.min(fw, fw + dx);
                        final int rb = Math.min(fh, py1 + dy);
                        if (rr <= rl || rb <= rt) continue;

                        Bitmap strip = decoders[i].decodeRegion(new Rect(rl, rt, rr, rb), opts);
                        if (strip == null) continue;
                        final int sw = strip.getWidth();
                        final int sh = strip.getHeight();
                        final int[] spx = new int[sw * sh];
                        strip.getPixels(spx, 0, sw, 0, 0, sw, sh);
                        strip.recycle();

                        final int fPy0 = py0;
                        final float sRatio = sharpRatios[i];
                        runRowParallel(ph, new RowTask() {
                            @Override
                            public void run(int sStart, int sEnd) {
                                for (int sy = sStart; sy < sEnd; sy++) {
                                    int my = (fPy0 + sy + dy) - rt;
                                    if (my < 0 || my >= sh) continue;
                                    int mRow = my * sw;
                                    int oRow = sy * fw;
                                    for (int sx = 0; sx < fw; sx++) {
                                        int mx = (sx + dx) - rl;
                                        if (mx < 0 || mx >= sw) continue;
                                        int c = spx[mRow + mx];
                                        int rv = (c >> 16) & 255;
                                        int gv = (c >> 8) & 255;
                                        int bv = c & 255;
                                        float ym = 0.299f * rv + 0.587f * gv + 0.114f * bv;
                                        float cbm = bv - ym;
                                        float crm = rv - ym;

                                        int oi = oRow + sx;
                                        float baseY = yAcc[oi] / wyAcc[oi];
                                        float baseCb = cbAcc[oi] / wcAcc[oi];
                                        float baseCr = crAcc[oi] / wcAcc[oi];

                                        float kY = baseSigma * (0.65f + 0.95f * (1f - baseY * 0.00392157f));
                                        float kC = kY * 1.75f;
                                        float nY = (ym - baseY) / kY;
                                        float nC = (Math.abs(cbm - baseCb) + Math.abs(crm - baseCr)) / kC;
                                        float wY = sRatio / (1f + nY * nY);
                                        float wC = sRatio / (1f + nC * nC);

                                        yAcc[oi] += ym * wY;
                                        wyAcc[oi] += wY;
                                        cbAcc[oi] += cbm * wC;
                                        crAcc[oi] += crm * wC;
                                        wcAcc[oi] += wC;
                                    }
                                }
                            }
                        });
                    }

                    final int[] merged = new int[nPx];
                    runRowParallel(ph, new RowTask() {
                        @Override
                        public void run(int sStart, int sEnd) {
                            for (int sy = sStart; sy < sEnd; sy++) {
                                int base = sy * fw;
                                for (int k = base; k < base + fw; k++) {
                                    float y = yAcc[k] / wyAcc[k];
                                    float cb = cbAcc[k] / wcAcc[k];
                                    float cr = crAcc[k] / wcAcc[k];
                                    float r = y + cr;
                                    float b = y + cb;
                                    float g = (y - 0.299f * r - 0.114f * b) * 1.7035775f;
                                    merged[k] = 0xFF000000 | (clampByte(r) << 16) | (clampByte(g) << 8) | clampByte(b);
                                }
                            }
                        }
                    });

                    if (needChromaClean) cleanShadowChromaInPlace(merged, fw, ph);
                    if (!isIntermediate) {
                        sharpenStripLumaInPlace(merged, fw, ph, sharpenStrength);
                    }
                    int stripRows = y1 - y0;
                    int dstY0 = y0 - cropY;
                    if (!needsCrop) {
                        writer.writeStrip(dstY0, merged, y0 - py0, stripRows);
                    } else {
                        int[] cStrip = new int[cropW * stripRows];
                        int srcStart = y0 - py0;
                        for (int r = 0; r < stripRows; r++) {
                            System.arraycopy(merged, (srcStart + r) * fw + cropX, cStrip, r * cropW, cropW);
                        }
                        writer.writeStrip(dstY0, cStrip, 0, stripRows);
                    }
                }

                byte[] rawOut = writer.compressJpeg(99);
                return copyExifTags(frames.get(refIdx), rawOut, oriTag);
            } finally {
                for (BitmapRegionDecoder d : decoders) {
                    if (d != null) try { d.recycle(); } catch (Exception ignored) {}
                }
                if (writer != null) writer.recycle();
            }
        }

        /**
         * Optimal unified JPEG pipeline when any combination of Anti-Blur, Denoise, HDR, and Detail
         * are active together:
         *   1. Anti-Blur ranks 0 EV base frames once and drops blurry duplicates / outliers
         *   2. Denoise fuses clean 0 EV frames onto the #1 sharpest anchor (skipping sharpen/crop if HDR follows)
         *   3. HDR fuses [cleanAnchor, ...extraEvFrames] anchored on index 0
         *   4. Detail sharpening runs exactly once at the final stage (never double-sharpened)
         *   5. Portrait bokeh runs once at the very end
         */
        private byte[] processCombinedJpegBurst(CaptureJob job, List<byte[]> readyFrames) throws Exception {
            int n = readyFrames.size();
            if (n == 0) throw new Exception("No burst frames captured");
            int bCount = Math.max(0, Math.min(n, job.baseCount));
            List<byte[]> baseFrames = new ArrayList<>();
            List<byte[]> hdrFrames = new ArrayList<>();
            for (int i = 0; i < n; i++) {
                if (i < bCount) baseFrames.add(readyFrames.get(i));
                else hdrFrames.add(readyFrames.get(i));
            }

            List<byte[]> cleanBase = baseFrames;
            if (job.wantAntiBlur && baseFrames.size() > 1) {
                double[] scores = new double[baseFrames.size()];
                int bestIdx = 0;
                double bestScore = -1.0;
                for (int i = 0; i < baseFrames.size(); i++) {
                    double s = scoreJpegSharpness(baseFrames.get(i));
                    scores[i] = s;
                    if (s > bestScore) {
                        bestScore = s;
                        bestIdx = i;
                    }
                }
                cleanBase = new ArrayList<>();
                cleanBase.add(baseFrames.get(bestIdx));
                if (job.wantDenoise) {
                    double minKeep = bestScore * 0.42;
                    for (int i = 0; i < baseFrames.size(); i++) {
                        if (i != bestIdx && scores[i] >= minKeep) {
                            cleanBase.add(baseFrames.get(i));
                        }
                    }
                }
            }

            byte[] resultBytes;
            if (job.wantHdr && hdrFrames.size() > 0) {
                byte[] anchorBytes = null;
                if (!cleanBase.isEmpty()) {
                    if (job.wantDenoise && cleanBase.size() > 1) {
                        anchorBytes = mergeDenoiseFrames(cleanBase, false, false, true);
                    } else {
                        anchorBytes = cleanBase.get(0);
                    }
                }
                List<byte[]> hdrInputs = new ArrayList<>();
                int forcedAnchor = -1;
                if (anchorBytes != null) {
                    hdrInputs.add(anchorBytes);
                    forcedAnchor = 0;
                }
                hdrInputs.addAll(hdrFrames);
                resultBytes = mergeHdrFrames(hdrInputs, job.wantDetail, job.isSelfie, forcedAnchor);
            } else if (job.wantDenoise && cleanBase.size() > 1) {
                resultBytes = mergeDenoiseFrames(cleanBase, job.wantDetail, job.isSelfie, false);
            } else if (!cleanBase.isEmpty()) {
                return processSingleJpegBytes(cleanBase.get(0), job.wantDetail, job.isSelfie, job.wantPortrait);
            } else {
                return processSingleJpegBytes(readyFrames.get(0), job.wantDetail, job.isSelfie, job.wantPortrait);
            }

            return applyPortraitBokehIfEnabled(resultBytes, job.wantPortrait);
        }

        /** Creamy natural Portrait Mode radial bokeh (downscaled multi-pass Gaussian blur + elliptical subject mask). */
        private void applyPortraitBokehInPlace(int[] pixels, int w, int h, float strength) {
            if (pixels == null || w < 32 || h < 32 || strength <= 0.01f) return;
            int scale = Math.max(2, Math.min(8, Math.round(Math.max(w, h) / 420f)));
            int bw = Math.max(24, w / scale);
            int bh = Math.max(24, h / scale);
            int bn = bw * bh;
            float[] r0 = new float[bn];
            float[] g0 = new float[bn];
            float[] b0 = new float[bn];
            for (int y = 0; y < bh; y++) {
                int sy = Math.min(h - 1, (y * h) / bh);
                int sRow = sy * w;
                int dRow = y * bw;
                for (int x = 0; x < bw; x++) {
                    int sx = Math.min(w - 1, (x * w) / bw);
                    int px = pixels[sRow + sx];
                    r0[dRow + x] = (px >> 16) & 255;
                    g0[dRow + x] = (px >> 8) & 255;
                    b0[dRow + x] = px & 255;
                }
            }
            float[] r1 = new float[bn];
            float[] g1 = new float[bn];
            float[] b1 = new float[bn];
            int rad = Math.max(3, Math.min(10, Math.round(4f + 5f * strength)));
            float inv = 1f / (2 * rad + 1);
            for (int pass = 0; pass < 2; pass++) {
                // Horizontal box blur
                for (int y = 0; y < bh; y++) {
                    int row = y * bw;
                    float sr = 0f, sg = 0f, sb = 0f;
                    for (int k = -rad; k <= rad; k++) {
                        int cx = Math.max(0, Math.min(bw - 1, k));
                        sr += r0[row + cx]; sg += g0[row + cx]; sb += b0[row + cx];
                    }
                    for (int x = 0; x < bw; x++) {
                        r1[row + x] = sr * inv; g1[row + x] = sg * inv; b1[row + x] = sb * inv;
                        int xAdd = Math.min(bw - 1, x + rad + 1);
                        int xSub = Math.max(0, x - rad);
                        sr += r0[row + xAdd] - r0[row + xSub];
                        sg += g0[row + xAdd] - g0[row + xSub];
                        sb += b0[row + xAdd] - b0[row + xSub];
                    }
                }
                // Vertical box blur
                for (int x = 0; x < bw; x++) {
                    float sr = 0f, sg = 0f, sb = 0f;
                    for (int k = -rad; k <= rad; k++) {
                        int cy = Math.max(0, Math.min(bh - 1, k));
                        sr += r1[cy * bw + x]; sg += g1[cy * bw + x]; sb += b1[cy * bw + x];
                    }
                    for (int y = 0; y < bh; y++) {
                        int idx = y * bw + x;
                        r0[idx] = sr * inv; g0[idx] = sg * inv; b0[idx] = sb * inv;
                        int yAdd = Math.min(bh - 1, y + rad + 1);
                        int ySub = Math.max(0, y - rad);
                        sr += r1[yAdd * bw + x] - r1[ySub * bw + x];
                        sg += g1[yAdd * bw + x] - g1[ySub * bw + x];
                        sb += b1[yAdd * bw + x] - b1[ySub * bw + x];
                    }
                }
            }
            float cxNorm = 0.5f;
            float cyNorm = h >= w ? 0.43f : 0.46f;
            float rxInv = 1f / 0.36f;
            float ryInv = 1f / 0.42f;
            for (int y = 0; y < h; y++) {
                float ny = (y / (float) Math.max(1, h - 1) - cyNorm) * ryInv;
                float fy = (y * (bh - 1)) / (float) Math.max(1, h - 1);
                int y0 = (int) fy;
                int y1 = Math.min(bh - 1, y0 + 1);
                float ty = fy - y0;
                int row = y * w;
                int bRow0 = y0 * bw;
                int bRow1 = y1 * bw;
                for (int x = 0; x < w; x++) {
                    float nx = (x / (float) Math.max(1, w - 1) - cxNorm) * rxInv;
                    float dist = (float) Math.sqrt(nx * nx + ny * ny);
                    float t = (dist - 0.68f) / 0.92f;
                    if (t <= 0f) continue;
                    if (t > 1f) t = 1f;
                    float mask = t * t * (3f - 2f * t) * strength;
                    float fx = (x * (bw - 1)) / (float) Math.max(1, w - 1);
                    int x0 = (int) fx;
                    int x1 = Math.min(bw - 1, x0 + 1);
                    float tx = fx - x0;
                    float w00 = (1f - tx) * (1f - ty), w10 = tx * (1f - ty);
                    float w01 = (1f - tx) * ty, w11 = tx * ty;
                    float br = r0[bRow0 + x0] * w00 + r0[bRow0 + x1] * w10 + r0[bRow1 + x0] * w01 + r0[bRow1 + x1] * w11;
                    float bg = g0[bRow0 + x0] * w00 + g0[bRow0 + x1] * w10 + g0[bRow1 + x0] * w01 + g0[bRow1 + x1] * w11;
                    float bb = b0[bRow0 + x0] * w00 + b0[bRow0 + x1] * w10 + b0[bRow1 + x0] * w01 + b0[bRow1 + x1] * w11;
                    // Gentle specular bokeh pop in bright background highlights
                    float lum = (0.2126f * br + 0.7152f * bg + 0.0722f * bb) / 255f;
                    if (lum > 0.76f) {
                        float boost = 1f + (lum - 0.76f) * 0.45f * mask;
                        br = Math.min(255f, br * boost);
                        bg = Math.min(255f, bg * boost);
                        bb = Math.min(255f, bb * boost);
                    }
                    int px = pixels[row + x];
                    float sr = (px >> 16) & 255;
                    float sg = (px >> 8) & 255;
                    float sb = px & 255;
                    int or = Math.max(0, Math.min(255, Math.round(sr + (br - sr) * mask)));
                    int og = Math.max(0, Math.min(255, Math.round(sg + (bg - sg) * mask)));
                    int ob = Math.max(0, Math.min(255, Math.round(sb + (bb - sb) * mask)));
                    pixels[row + x] = (px & 0xFF000000) | (or << 16) | (og << 8) | ob;
                }
            }
        }

        private byte[] applyPortraitBokehIfEnabled(byte[] bytes, boolean wantPortrait) {
            if (!wantPortrait || bytes == null || bytes.length == 0) return bytes;
            Bitmap src = null;
            try {
                BitmapFactory.Options bOpts = new BitmapFactory.Options();
                bOpts.inJustDecodeBounds = true;
                BitmapFactory.decodeByteArray(bytes, 0, bytes.length, bOpts);
                long totalPx = (long) bOpts.outWidth * (long) bOpts.outHeight;
                long avail = Math.max(0L, Runtime.getRuntime().maxMemory() - (Runtime.getRuntime().totalMemory() - Runtime.getRuntime().freeMemory()));
                if (totalPx <= 0 || totalPx * 8L > (long) (avail * 0.65)) return bytes;
                int oriTag = readExifOrientation(bytes);
                BitmapFactory.Options opts = new BitmapFactory.Options();
                opts.inPreferredConfig = Bitmap.Config.ARGB_8888;
                src = BitmapFactory.decodeByteArray(bytes, 0, bytes.length, opts);
                if (src == null) return bytes;
                int w = src.getWidth(), h = src.getHeight();
                int[] px = new int[w * h];
                src.getPixels(px, 0, w, 0, 0, w, h);
                src.recycle();
                src = null;
                applyPortraitBokehInPlace(px, w, h, 0.88f);
                Bitmap out = Bitmap.createBitmap(px, w, h, Bitmap.Config.ARGB_8888);
                ByteArrayOutputStream baos = new ByteArrayOutputStream();
                out.compress(Bitmap.CompressFormat.JPEG, 99, baos);
                out.recycle();
                return copyExifTags(bytes, baos.toByteArray(), oriTag);
            } catch (Throwable ignored) {
                return bytes;
            } finally {
                if (src != null && !src.isRecycled()) src.recycle();
            }
        }

        /** Fast OOM-safe single-pass full-resolution selfie mirror, aspect crop, sharpening, and/or portrait bokeh with EXIF preserved. */
        private byte[] processSingleJpegBytes(byte[] bytes, boolean applyDetail, boolean mirrorSelfie) {
            return processSingleJpegBytes(bytes, applyDetail, mirrorSelfie, false);
        }

        private byte[] processSingleJpegBytes(byte[] bytes, boolean applyDetail, boolean mirrorSelfie, boolean wantPortrait) {
            boolean needsCrop = curAspectRatio != null && !"full".equals(curAspectRatio) && !curAspectRatio.isEmpty();
            if (!applyDetail && !mirrorSelfie && !needsCrop && !wantPortrait) return bytes;
            Bitmap src = null;
            FullResStripWriter writer = null;
            try {
                BitmapFactory.Options bOpts = new BitmapFactory.Options();
                bOpts.inJustDecodeBounds = true;
                BitmapFactory.decodeByteArray(bytes, 0, bytes.length, bOpts);
                int bw = bOpts.outWidth;
                int bh = bOpts.outHeight;
                if (bw <= 0 || bh <= 0) return bytes;
                long totalPx = (long) bw * (long) bh;
                long maxMem = Runtime.getRuntime().maxMemory();
                long usedMem = Runtime.getRuntime().totalMemory() - Runtime.getRuntime().freeMemory();
                long avail = Math.max(0L, maxMem - usedMem);
                long neededInMem = totalPx * 4L * 3L;
                // For ultra-large 200MP captures that exceed safe heap bounds, return untouched full-res bytes
                if (totalPx > 120_000_000L && neededInMem >= (long) (avail * 0.62)) {
                    return bytes;
                }
                int oriTag = readExifOrientation(bytes);
                int rotDeg = rotationDegreesFromExif(oriTag);
                if (neededInMem < (long) (avail * 0.62)) {
                    BitmapFactory.Options opts = new BitmapFactory.Options();
                    opts.inPreferredConfig = Bitmap.Config.ARGB_8888;
                    src = BitmapFactory.decodeByteArray(bytes, 0, bytes.length, opts);
                    if (src == null) return bytes;
                    int w = src.getWidth();
                    int h = src.getHeight();
                    if (!applyDetail && !needsCrop && !wantPortrait && mirrorSelfie) {
                        Matrix m = new Matrix();
                        if (rotDeg == 90 || rotDeg == 270) {
                            m.postScale(1f, -1f, w * 0.5f, h * 0.5f);
                        } else {
                            m.postScale(-1f, 1f, w * 0.5f, h * 0.5f);
                        }
                        Bitmap flipped = Bitmap.createBitmap(src, 0, 0, w, h, m, true);
                        src.recycle();
                        src = null;
                        ByteArrayOutputStream baos = new ByteArrayOutputStream();
                        flipped.compress(Bitmap.CompressFormat.JPEG, 99, baos);
                        flipped.recycle();
                        return copyExifTags(bytes, baos.toByteArray(), oriTag);
                    }
                    int[] buf = new int[w * h];
                    src.getPixels(buf, 0, w, 0, 0, w, h);
                    src.recycle();
                    src = null;
                    int[] outWH = new int[2];
                    int[] cropped = cropPixelsToAspect(buf, w, h, curAspectRatio, outWH);
                    if (applyDetail) {
                        sharpenStripLumaInPlace(cropped, outWH[0], outWH[1], 0.72f);
                    }
                    if (wantPortrait) {
                        applyPortraitBokehInPlace(cropped, outWH[0], outWH[1], 0.88f);
                    }
                    writer = new FullResStripWriter(outWH[0], outWH[1], mirrorSelfie, rotDeg);
                    writer.writeStrip(0, cropped, 0, outWH[1]);
                    byte[] rawOut = writer.compressJpeg(99);
                    return copyExifTags(bytes, rawOut, oriTag);
                }
                // Safe strip path for 50MP-108MP unbinned JPEGs when heap is tight
                BitmapRegionDecoder decoder = null;
                try {
                    decoder = BitmapRegionDecoder.newInstance(bytes, 0, bytes.length, false);
                    int[] cr = computeAspectCropRect(bw, bh, curAspectRatio);
                    int cropX = cr[0], cropY = cr[1], cropW = cr[2], cropH = cr[3];
                    boolean doCrop = (cropX != 0 || cropY != 0 || cropW != bw || cropH != bh);
                    writer = new FullResStripWriter(cropW, cropH, mirrorSelfie, rotDeg);
                    int stripH = Math.max(768, (cropH + 3) / 4);
                    int pad = applyDetail ? 3 : 0;
                    BitmapFactory.Options opts = new BitmapFactory.Options();
                    opts.inPreferredConfig = Bitmap.Config.ARGB_8888;
                    for (int y0 = cropY; y0 < cropY + cropH; y0 += stripH) {
                        int y1 = Math.min(cropY + cropH, y0 + stripH);
                        int py0 = Math.max(0, y0 - pad);
                        int py1 = Math.min(bh, y1 + pad);
                        int ph = py1 - py0;
                        int rLeft = doCrop ? Math.max(0, cropX - pad) : 0;
                        int rRight = doCrop ? Math.min(bw, cropX + cropW + pad) : bw;
                        int rw = rRight - rLeft;
                        Bitmap strip = decoder.decodeRegion(new Rect(rLeft, py0, rRight, py1), opts);
                        if (strip == null) return bytes;
                        int[] spx = new int[rw * ph];
                        strip.getPixels(spx, 0, rw, 0, 0, rw, ph);
                        strip.recycle();
                        if (applyDetail) {
                            sharpenStripLumaInPlace(spx, rw, ph, 0.68f);
                        }
                        int stripRows = y1 - y0;
                        int dstY0 = y0 - cropY;
                        int srcYOff = y0 - py0;
                        if (rw == cropW && rLeft == cropX) {
                            writer.writeStrip(dstY0, spx, srcYOff, stripRows);
                        } else {
                            int[] cStrip = new int[cropW * stripRows];
                            int xOff = cropX - rLeft;
                            for (int r = 0; r < stripRows; r++) {
                                System.arraycopy(spx, (srcYOff + r) * rw + xOff, cStrip, r * cropW, cropW);
                            }
                            writer.writeStrip(dstY0, cStrip, 0, stripRows);
                        }
                    }
                    byte[] rawOut = writer.compressJpeg(99);
                    return copyExifTags(bytes, rawOut, oriTag);
                } finally {
                    if (decoder != null) try { decoder.recycle(); } catch (Exception ignored) {}
                }
            } catch (Throwable t) {
                return bytes;
            } finally {
                if (src != null && !src.isRecycled()) src.recycle();
                if (writer != null) writer.recycle();
            }
        }

        private void saveCopyToDcim(byte[] bytes, String filename, String mime) {
            try {
                if (Build.VERSION.SDK_INT >= 29) {
                    ContentResolver resolver = getContentResolver();
                    ContentValues values = new ContentValues();
                    values.put(MediaStore.MediaColumns.DISPLAY_NAME, filename);
                    values.put(MediaStore.MediaColumns.MIME_TYPE, mime);
                    values.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DCIM + "/FilmSim");
                    values.put(MediaStore.MediaColumns.IS_PENDING, 1);
                    Uri uri = resolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values);
                    if (uri != null) {
                        OutputStream os = resolver.openOutputStream(uri);
                        if (os != null) {
                            os.write(bytes);
                            os.flush();
                            os.close();
                        }
                        values.clear();
                        values.put(MediaStore.MediaColumns.IS_PENDING, 0);
                        resolver.update(uri, values, null, null);
                        lastSavedPhotoUri = uri;
                    }
                } else {
                    File dir = new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DCIM), "FilmSim");
                    if (!dir.exists()) dir.mkdirs();
                    File out = new File(dir, filename);
                    FileOutputStream fos = new FileOutputStream(out);
                    fos.write(bytes);
                    fos.flush();
                    fos.close();
                    MediaScannerConnection.scanFile(
                        this,
                        new String[]{ out.getAbsolutePath() },
                        new String[]{ mime },
                        new MediaScannerConnection.OnScanCompletedListener() {
                            @Override
                            public void onScanCompleted(String path, Uri uri) {
                                if (uri != null) lastSavedPhotoUri = uri;
                            }
                        }
                    );
                }
            } catch (Exception ignored) {}
        }

        private void writeCaptureResult(String reqId, byte[] bytes, String filename, String mime) throws Exception {
            // Store finished photos directly in bounded RAM to avoid slow flash storage writes/reads.
            // Fall back to cache file for oversized DNGs or when total in-flight RAM budget is full.
            if (bytes != null && bytes.length <= MAX_RAM_CAPTURE_ITEM_BYTES) {
                synchronized (capturedFiles) {
                    if (capturedRamBytesTotal + bytes.length <= MAX_RAM_CAPTURE_TOTAL_BYTES) {
                        byte[] prev = capturedRamBytes.put(reqId, bytes);
                        if (prev != null) capturedRamBytesTotal -= prev.length;
                        capturedRamBytesTotal += bytes.length;
                        captureFilenames.put(reqId, filename);
                        captureMimes.put(reqId, mime);
                        return;
                    }
                }
            }
            File out = new File(getCacheDir(), "filmsim_" + reqId + (mime.contains("dng") ? ".dng" : ".jpg"));
            FileOutputStream fos = new FileOutputStream(out);
            fos.write(bytes);
            fos.flush();
            fos.close();
            synchronized (capturedFiles) {
                capturedFiles.put(reqId, out);
                captureFilenames.put(reqId, filename);
                captureMimes.put(reqId, mime);
            }
        }

        private void tryFinalizeRawCapture(final CaptureJob job) {
            final TotalCaptureResult rawRes;
            final Image rawImg;
            final byte[] jpgBytes;
            synchronized (camLock) {
                if (job == null || !"raw".equals(job.mode)) return;
                if (job.rawResult == null || job.rawImage == null) return;
                if ("raw+jpg".equals(job.rawFormat) && job.rawJpegBytes == null) return;
                pendingJobs.remove(job);
                rawRes = job.rawResult;
                rawImg = job.rawImage;
                jpgBytes = job.rawJpegBytes;
                job.rawResult = null;
                job.rawImage = null;
                job.rawJpegBytes = null;
            }

            submitProcTask(job.requestId, new Runnable() {
                @Override
                public void run() {
                    DngCreator dng = null;
                    try {
                        String stamp = new SimpleDateFormat("yyyyMMdd_HHmmss", Locale.US).format(new Date());
                        String dngName = "RAW_" + stamp + "_" + job.equiv35mm + "mm.dng";
                        String jpgName = "IMG_" + stamp + "_" + job.equiv35mm + "mm.jpg";
                        ByteArrayOutputStream dngOut = new ByteArrayOutputStream();
                        dng = new DngCreator(job.rawCc, rawRes);
                        dng.setOrientation(exifOrientationFromDegrees(job.rawOrientation));
                        dng.writeImage(dngOut, rawImg);
                        byte[] dngBytes = dngOut.toByteArray();

                        // Always archive RAW .dng to DCIM/FilmSim on device
                        saveCopyToDcim(dngBytes, dngName, "image/x-adobe-dng");

                        if ("raw+jpg".equals(job.rawFormat) && jpgBytes != null) {
                            // Archive processed JPEG to DCIM/FilmSim too, and send the real 14-bit .dng to the editor
                            byte[] finalJpg = processSingleJpegBytes(jpgBytes, job.wantDetail, job.isSelfie, job.wantPortrait);
                            saveCopyToDcim(finalJpg, jpgName, "image/jpeg");
                        }
                        writeCaptureResult(job.requestId, dngBytes, dngName, "image/x-adobe-dng");
                        notifyNativePhotoReady(job.requestId, true, "");
                    } catch (Exception e) {
                        notifyNativePhotoReady(job.requestId, false, e.getMessage());
                    } finally {
                        if (dng != null) {
                            try { dng.close(); } catch (Exception ignored) {}
                        }
                        try { rawImg.close(); } catch (Exception ignored) {}
                    }
                }
            });
        }

        private boolean isRawInRamSupported(CameraCharacteristics cc) {
            if (cc == null) return false;
            try {
                Integer cfa = cc.get(CameraCharacteristics.SENSOR_INFO_COLOR_FILTER_ARRANGEMENT);
                Integer wl = cc.get(CameraCharacteristics.SENSOR_INFO_WHITE_LEVEL);
                if (cfa == null || wl == null || wl <= 16) return false;
                return cfa == CameraCharacteristics.SENSOR_INFO_COLOR_FILTER_ARRANGEMENT_RGGB
                    || cfa == CameraCharacteristics.SENSOR_INFO_COLOR_FILTER_ARRANGEMENT_GRBG
                    || cfa == CameraCharacteristics.SENSOR_INFO_COLOR_FILTER_ARRANGEMENT_GBRG
                    || cfa == CameraCharacteristics.SENSOR_INFO_COLOR_FILTER_ARRANGEMENT_BGGR;
            } catch (Exception e) {
                return false;
            }
        }

        private boolean hasRamBudgetForRaw(Size rawSize, int frameCount) {
            if (rawSize == null || frameCount <= 0) return false;
            long px = (long) rawSize.getWidth() * rawSize.getHeight();
            // Guard against 50MP+ full-res RAW bursts OOMing WebView/Android heap
            if (px > 20_000_000L && frameCount > 1) return false;
            if (px > 36_000_000L) return false;
            long estBytes = (px * 2L * frameCount) + (px * 4L) + (48L * 1024L * 1024L);
            try {
                Runtime rt = Runtime.getRuntime();
                long heapUsed = rt.totalMemory() - rt.freeMemory();
                long heapFree = Math.max(0L, rt.maxMemory() - heapUsed);
                if (heapFree < estBytes) return false;
                ActivityManager am = (ActivityManager) getSystemService(Context.ACTIVITY_SERVICE);
                if (am != null) {
                    ActivityManager.MemoryInfo mi = new ActivityManager.MemoryInfo();
                    am.getMemoryInfo(mi);
                    if (mi.lowMemory || mi.availMem < estBytes) return false;
                }
                return true;
            } catch (Exception e) {
                return false;
            }
        }

        private RawFrameSnapshot copyRawImageToRamSnapshot(Image img) {
            if (img == null) return null;
            int w = img.getWidth();
            int h = img.getHeight();
            Image.Plane[] planes = img.getPlanes();
            if (planes == null || planes.length == 0 || w <= 0 || h <= 0) return null;
            Image.Plane p = planes[0];
            ByteBuffer buf = p.getBuffer();
            int rowStride = p.getRowStride();
            int pixelStride = Math.max(2, p.getPixelStride());
            if (buf == null || rowStride < w * 2) return null;
            buf.rewind();
            short[] samples = new short[w * h];
            byte[] rowBytes = new byte[rowStride];
            int limit = buf.limit();
            for (int y = 0; y < h; y++) {
                int pos = y * rowStride;
                if (pos >= limit) break;
                buf.position(pos);
                int toRead = Math.min(rowStride, buf.remaining());
                if (toRead < w * 2) break;
                buf.get(rowBytes, 0, toRead);
                int dstRow = y * w;
                for (int x = 0; x < w; x++) {
                    int o = x * pixelStride;
                    if (o + 1 < toRead) {
                        int lo = rowBytes[o] & 0xFF;
                        int hi = rowBytes[o + 1] & 0xFF;
                        samples[dstRow + x] = (short) (lo | (hi << 8));
                    }
                }
            }
            return new RawFrameSnapshot(samples, w, h);
        }

        private static float[] extractBlackLevels(CameraCharacteristics cc, TotalCaptureResult res) {
            float[] bl = new float[]{ 64f, 64f, 64f, 64f };
            try {
                if (res != null) {
                    float[] dyn = res.get(CaptureResult.SENSOR_DYNAMIC_BLACK_LEVEL);
                    if (dyn != null && dyn.length >= 4) {
                        for (int i = 0; i < 4; i++) bl[i] = dyn[i];
                        return bl;
                    }
                }
                if (cc != null) {
                    BlackLevelPattern pat = cc.get(CameraCharacteristics.SENSOR_BLACK_LEVEL_PATTERN);
                    if (pat != null) {
                        int[] arr = new int[4];
                        pat.copyTo(arr, 0);
                        for (int i = 0; i < 4; i++) bl[i] = arr[i];
                    }
                }
            } catch (Exception ignored) {}
            return bl;
        }

        private static float[] extractWbGains(TotalCaptureResult res) {
            float[] g = new float[]{ 1f, 1f, 1f, 1f };
            try {
                RggbChannelVector v = res != null ? res.get(CaptureResult.COLOR_CORRECTION_GAINS) : null;
                if (v != null) {
                    float r = v.getRed();
                    float ge = v.getGreenEven();
                    float go = v.getGreenOdd();
                    float b = v.getBlue();
                    if (Float.isFinite(r) && r > 0.1f && Float.isFinite(b) && b > 0.1f) {
                        float gAvg = Math.max(0.1f, 0.5f * (ge + go));
                        g[0] = r / gAvg;
                        g[1] = 1f;
                        g[2] = 1f;
                        g[3] = b / gAvg;
                    }
                }
            } catch (Exception ignored) {}
            return g;
        }

        private static float[] extractCcm(TotalCaptureResult res) {
            float[] m = new float[]{ 1f, 0f, 0f, 0f, 1f, 0f, 0f, 0f, 1f };
            try {
                ColorSpaceTransform cst = res != null ? res.get(CaptureResult.COLOR_CORRECTION_TRANSFORM) : null;
                if (cst != null) {
                    Rational[] els = new Rational[9];
                    cst.copyElements(els, 0);
                    float[] parsed = new float[9];
                    boolean ok = true;
                    float sum = 0f;
                    for (int i = 0; i < 9; i++) {
                        if (els[i] == null || els[i].getDenominator() == 0) { ok = false; break; }
                        float val = els[i].floatValue();
                        if (!Float.isFinite(val)) { ok = false; break; }
                        parsed[i] = val;
                        sum += Math.abs(val);
                    }
                    if (ok && sum > 0.5f) return parsed;
                }
            } catch (Exception ignored) {}
            return m;
        }

        private static int bayerChannel(int cfa, int x, int y) {
            // 0 = R, 1 = Gr/G, 2 = Gb/G, 3 = B
            int idx = ((y & 1) << 1) | (x & 1);
            if (cfa == CameraCharacteristics.SENSOR_INFO_COLOR_FILTER_ARRANGEMENT_RGGB) {
                return idx;
            } else if (cfa == CameraCharacteristics.SENSOR_INFO_COLOR_FILTER_ARRANGEMENT_GRBG) {
                final int[] map = new int[]{ 1, 0, 3, 2 };
                return map[idx];
            } else if (cfa == CameraCharacteristics.SENSOR_INFO_COLOR_FILTER_ARRANGEMENT_GBRG) {
                final int[] map = new int[]{ 2, 3, 0, 1 };
                return map[idx];
            } else {
                final int[] map = new int[]{ 3, 2, 1, 0 };
                return map[idx];
            }
        }

        private static float scoreRawSharpness(RawFrameSnapshot f) {
            int w = f.width;
            int h = f.height;
            short[] s = f.samples;
            int step = Math.max(4, Math.min(w, h) / 160);
            double energy = 0.0;
            int count = 0;
            for (int y = step; y < h - step; y += step) {
                int row = y * w;
                for (int x = step; x < w - step; x += step) {
                    int c = s[row + x] & 0xFFFF;
                    int r = s[row + x + step] & 0xFFFF;
                    int d = s[(y + step) * w + x] & 0xFFFF;
                    int gx = r - c;
                    int gy = d - c;
                    energy += gx * gx + gy * gy;
                    count++;
                }
            }
            return count > 0 ? (float) (energy / count) : 0f;
        }

        private float[] normalizeRawFrame(RawFrameSnapshot f, float[] blackLevel, float whiteLevel) {
            int len = f.width * f.height;
            float[] out = new float[len];
            float blAvg = 0.25f * (blackLevel[0] + blackLevel[1] + blackLevel[2] + blackLevel[3]);
            float denom = Math.max(16f, whiteLevel - blAvg);
            float invDenom = 1f / denom;
            short[] src = f.samples;
            for (int i = 0; i < len; i++) {
                float v = ((src[i] & 0xFFFF) - blAvg) * invDenom;
                out[i] = v < 0f ? 0f : (v > 1.25f ? 1.25f : v);
            }
            return out;
        }

        private byte[] developRawFramesToJpeg(
            List<RawFrameSnapshot> frames,
            List<TotalCaptureResult> results,
            CameraCharacteristics cc,
            String mode,
            int orientationDeg,
            boolean isSelfie,
            boolean wantDetail,
            boolean wantPortrait,
            boolean wantAntiBlur,
            boolean wantDenoise,
            boolean wantHdr,
            int baseCount
        ) throws Exception {
            if (frames == null || frames.isEmpty()) throw new Exception("No RAW frames captured");
            final boolean isCombo = "raw_combo".equals(mode);
            final boolean doAntiBlur = isCombo ? wantAntiBlur : "raw_antiblur".equals(mode);
            final boolean doDenoise = isCombo ? wantDenoise : "raw_denoise".equals(mode);
            final boolean doHdr = isCombo ? wantHdr : "raw_hdr".equals(mode);

            final int totalFrames = frames.size();
            final int effBaseCount = isCombo
                ? Math.max(0, Math.min(totalFrames, baseCount))
                : (doHdr ? 0 : totalFrames);

            // 1. Score 0 EV base frames (or all frames if pure Anti-Blur) to pick sharpest anchor
            int bestIdx = 0;
            float[] baseScores = effBaseCount > 0 ? new float[effBaseCount] : null;
            float bestSharp = -1f;
            if (effBaseCount > 1 && (doAntiBlur || doDenoise)) {
                for (int i = 0; i < effBaseCount; i++) {
                    float sc = scoreRawSharpness(frames.get(i));
                    baseScores[i] = sc;
                    if (sc > bestSharp) {
                        bestSharp = sc;
                        bestIdx = i;
                    }
                }
            } else if (!isCombo && doHdr && totalFrames >= 3) {
                bestIdx = totalFrames / 2;
            } else if (isCombo && effBaseCount == 0 && totalFrames >= 3) {
                bestIdx = totalFrames / 2;
            }

            RawFrameSnapshot refSnap = frames.get(bestIdx);
            TotalCaptureResult refRes = (results != null && bestIdx < results.size()) ? results.get(bestIdx) : latestPreviewResult;

            final int w = refSnap.width;
            final int h = refSnap.height;
            final int cfa = cc.get(CameraCharacteristics.SENSOR_INFO_COLOR_FILTER_ARRANGEMENT);
            final Integer wlObj = cc.get(CameraCharacteristics.SENSOR_INFO_WHITE_LEVEL);
            final float whiteLevel = (wlObj != null && wlObj > 16) ? wlObj.floatValue() : 1023f;
            final float[] blackLevel = extractBlackLevels(cc, refRes);
            final float[] wbGains = extractWbGains(refRes);
            final float[] ccm = extractCcm(refRes);

            // 2. Start from sharpest anchor; temporally denoise 0 EV stack in linear Bayer space first
            float[] baseBayer = normalizeRawFrame(refSnap, blackLevel, whiteLevel);
            if (doDenoise && effBaseCount > 1) {
                final float[] acc = new float[w * h];
                final float[] wSum = new float[w * h];
                for (int i = 0; i < w * h; i++) {
                    acc[i] = baseBayer[i];
                    wSum[i] = 1f;
                }
                float minKeep = (doAntiBlur && bestSharp > 0f) ? (bestSharp * 0.42f) : -1f;
                for (int fi = 0; fi < effBaseCount; fi++) {
                    if (fi == bestIdx) continue;
                    if (minKeep > 0f && baseScores != null && baseScores[fi] < minKeep) continue;
                    RawFrameSnapshot f = frames.get(fi);
                    if (f.width != w || f.height != h) continue;
                    TotalCaptureResult r = (results != null && fi < results.size()) ? results.get(fi) : refRes;
                    float[] fLin = normalizeRawFrame(f, extractBlackLevels(cc, r), whiteLevel);
                    for (int i = 0; i < w * h; i++) {
                        float d = Math.abs(fLin[i] - baseBayer[i]);
                        float wt = d < 0.085f ? 1.15f : (d < 0.20f ? 0.52f : 0.06f);
                        acc[i] += fLin[i] * wt;
                        wSum[i] += wt;
                    }
                }
                for (int i = 0; i < w * h; i++) {
                    baseBayer[i] = acc[i] / Math.max(1f, wSum[i]);
                }
            }

            // 3. Fuse clean 0 EV Bayer anchor with non-zero EV HDR brackets in linear radiance space
            final float[] mergedBayer;
            int hdrStartIdx = isCombo ? effBaseCount : 0;
            if (doHdr && (totalFrames - hdrStartIdx) > 0 && totalFrames > 1) {
                final Long refExpObj = refRes != null ? refRes.get(CaptureResult.SENSOR_EXPOSURE_TIME) : null;
                final Integer refIsoObj = refRes != null ? refRes.get(CaptureResult.SENSOR_SENSITIVITY) : null;
                final double refEv = Math.max(1e-6, (refExpObj != null ? refExpObj : 16_000_000L) * (refIsoObj != null ? refIsoObj : 100));
                mergedBayer = new float[w * h];
                final float[] wSum = new float[w * h];
                float anchorWtBoost = doDenoise ? 1.35f : 1.0f;
                for (int i = 0; i < w * h; i++) {
                    float v = baseBayer[i];
                    float wt = ((v > 0.04f && v < 0.88f) ? 1.0f : 0.35f) * anchorWtBoost;
                    mergedBayer[i] = v * wt;
                    wSum[i] = wt;
                }
                for (int fi = hdrStartIdx; fi < totalFrames; fi++) {
                    if (!isCombo && fi == bestIdx) continue;
                    RawFrameSnapshot f = frames.get(fi);
                    if (f.width != w || f.height != h) continue;
                    TotalCaptureResult r = (results != null && fi < results.size()) ? results.get(fi) : refRes;
                    float[] blF = extractBlackLevels(cc, r);
                    float[] fLin = normalizeRawFrame(f, blF, whiteLevel);
                    Long fExpObj = r != null ? r.get(CaptureResult.SENSOR_EXPOSURE_TIME) : null;
                    Integer fIsoObj = r != null ? r.get(CaptureResult.SENSOR_SENSITIVITY) : null;
                    double fEv = Math.max(1e-6, (fExpObj != null ? fExpObj : 16_000_000L) * (fIsoObj != null ? fIsoObj : 100));
                    float gain = (float) Math.max(0.15, Math.min(6.0, refEv / fEv));
                    for (int i = 0; i < w * h; i++) {
                        float rawV = fLin[i];
                        if (rawV >= 0.96f || (gain > 1.2f && rawV <= 0.01f)) continue;
                        float aligned = rawV * gain;
                        float refV = baseBayer[i];
                        float diff = Math.abs(aligned - refV);
                        float ghost = (refV < 0.85f && refV > 0.05f) ? Math.max(0.08f, 1f - diff * 3.5f) : 1.0f;
                        float wt = (rawV > 0.08f && rawV < 0.82f ? 0.9f : 0.4f) * ghost;
                        mergedBayer[i] += aligned * wt;
                        wSum[i] += wt;
                    }
                }
                for (int i = 0; i < w * h; i++) {
                    mergedBayer[i] = wSum[i] > 0f ? (mergedBayer[i] / wSum[i]) : baseBayer[i];
                }
            } else {
                mergedBayer = baseBayer;
            }

            final int[] pixels = new int[w * h];
            final float gR = wbGains[0];
            final float gB = wbGains[3];
            final float m0 = ccm[0], m1 = ccm[1], m2 = ccm[2];
            final float m3 = ccm[3], m4 = ccm[4], m5 = ccm[5];
            final float m6 = ccm[6], m7 = ccm[7], m8 = ccm[8];

            runRowParallel(h, new RowTask() {
                @Override
                public void run(int rowStart, int rowEnd) {
                    for (int y = rowStart; y < rowEnd; y++) {
                        int y0 = y > 0 ? y - 1 : 0;
                        int y1 = y + 1 < h ? y + 1 : h - 1;
                        int rC = y * w;
                        int rU = y0 * w;
                        int rD = y1 * w;
                        for (int x = 0; x < w; x++) {
                            int x0 = x > 0 ? x - 1 : 0;
                            int x1 = x + 1 < w ? x + 1 : w - 1;
                            int ch = bayerChannel(cfa, x, y);
                            float c = mergedBayer[rC + x];
                            float rVal, gVal, bVal;
                            if (ch == 0) {
                                rVal = c;
                                gVal = 0.25f * (mergedBayer[rC + x0] + mergedBayer[rC + x1] + mergedBayer[rU + x] + mergedBayer[rD + x]);
                                bVal = 0.25f * (mergedBayer[rU + x0] + mergedBayer[rU + x1] + mergedBayer[rD + x0] + mergedBayer[rD + x1]);
                            } else if (ch == 3) {
                                bVal = c;
                                gVal = 0.25f * (mergedBayer[rC + x0] + mergedBayer[rC + x1] + mergedBayer[rU + x] + mergedBayer[rD + x]);
                                rVal = 0.25f * (mergedBayer[rU + x0] + mergedBayer[rU + x1] + mergedBayer[rD + x0] + mergedBayer[rD + x1]);
                            } else {
                                gVal = c;
                                int chH = bayerChannel(cfa, x1, y);
                                float hAvg = 0.5f * (mergedBayer[rC + x0] + mergedBayer[rC + x1]);
                                float vAvg = 0.5f * (mergedBayer[rU + x] + mergedBayer[rD + x]);
                                if (chH == 0) {
                                    rVal = hAvg;
                                    bVal = vAvg;
                                } else {
                                    rVal = vAvg;
                                    bVal = hAvg;
                                }
                            }
                            float rawMax = Math.max(rVal, Math.max(gVal, bVal));
                            float rawMin = Math.min(rVal, Math.min(gVal, bVal));
                            rVal *= gR;
                            bVal *= gB;
                            if (rawMax >= 0.92f) {
                                float satPeak = Math.max(rVal, Math.max(gVal, bVal));
                                if (gVal >= 0.94f && gVal < satPeak && rawMin > 0.35f) {
                                    float gT = Math.min(1f, (gVal - 0.94f) / 0.055f);
                                    float gSm = gT * gT * (3f - 2f * gT);
                                    gVal += (satPeak - gVal) * gSm;
                                }
                                if (rawMin >= 0.72f) {
                                    float nT = Math.min(1f, (rawMin - 0.72f) / 0.26f);
                                    float nSm = nT * nT * (3f - 2f * nT);
                                    rVal += (satPeak - rVal) * nSm;
                                    gVal += (satPeak - gVal) * nSm;
                                    bVal += (satPeak - bVal) * nSm;
                                }
                            }
                            float lr = Math.max(0f, m0 * rVal + m1 * gVal + m2 * bVal);
                            float lg = Math.max(0f, m3 * rVal + m4 * gVal + m5 * bVal);
                            float lb = Math.max(0f, m6 * rVal + m7 * gVal + m8 * bVal);
                            pixels[rC + x] = packToneMappedHdrPixel(lr, lg, lb);
                        }
                    }
                }
            });

            if (doDenoise) {
                cleanShadowChromaInPlace(pixels, w, h);
            }
            // 4. Single final Detail sharpening pass in RAM BEFORE JPEG compression
            if (wantDetail) {
                sharpenStripLumaInPlace(pixels, w, h, 0.72f);
            } else if (doDenoise || doHdr) {
                sharpenStripLumaInPlace(pixels, w, h, 0.36f);
            }
            if (wantPortrait) {
                applyPortraitBokehInPlace(pixels, w, h, 0.88f);
            }
            Bitmap bmp = Bitmap.createBitmap(pixels, w, h, Bitmap.Config.ARGB_8888);
            Matrix mat = new Matrix();
            if (orientationDeg != 0) mat.postRotate(orientationDeg);
            if (isSelfie) mat.postScale(-1f, 1f);
            Bitmap finalBmp = bmp;
            if (!mat.isIdentity()) {
                finalBmp = Bitmap.createBitmap(bmp, 0, 0, bmp.getWidth(), bmp.getHeight(), mat, true);
                if (finalBmp != bmp) bmp.recycle();
            }
            ByteArrayOutputStream out = new ByteArrayOutputStream(2 * 1024 * 1024);
            finalBmp.compress(Bitmap.CompressFormat.JPEG, 98, out);
            finalBmp.recycle();
            return out.toByteArray();
        }

        private void tryFinalizeRawToJpeg(final CaptureJob job) {
            final List<RawFrameSnapshot> readySnaps;
            final List<TotalCaptureResult> readyRes;
            synchronized (camLock) {
                if (job == null || !isRawToJpgMode(job.mode)) return;
                if (job.rawFrames.size() < job.expectedFrames) return;
                if (job.rawResults.size() < job.expectedFrames) return;
                pendingJobs.remove(job);
                readySnaps = new ArrayList<>(job.rawFrames);
                readyRes = new ArrayList<>(job.rawResults);
                job.rawFrames.clear();
                job.rawResults.clear();
            }

            submitProcTask(job.requestId, new Runnable() {
                @Override
                public void run() {
                    try {
                        String statusMsg = "Developing RAW in RAM…";
                        if ("raw_combo".equals(job.mode) || "raw_hdr".equals(job.mode) || "raw_denoise".equals(job.mode)) {
                            StringBuilder sb = new StringBuilder("RAW");
                            if (job.wantAntiBlur || "raw_antiblur".equals(job.mode)) sb.append(" sharp");
                            if (job.wantDenoise || "raw_denoise".equals(job.mode)) sb.append(" + denoise");
                            if (job.wantHdr || "raw_hdr".equals(job.mode)) sb.append(" + HDR");
                            sb.append(" in RAM…");
                            statusMsg = sb.toString();
                        }
                        notifyCaptureStatus(job.requestId, statusMsg);
                        byte[] jpg = developRawFramesToJpeg(
                            readySnaps,
                            readyRes,
                            job.rawCc,
                            job.mode,
                            job.rawOrientation,
                            job.isSelfie,
                            job.wantDetail,
                            job.wantPortrait,
                            job.wantAntiBlur,
                            job.wantDenoise,
                            job.wantHdr,
                            job.baseCount
                        );
                        String stamp = new SimpleDateFormat("yyyyMMdd_HHmmss", Locale.US).format(new Date());
                        String name = "IMG_" + stamp + "_" + job.equiv35mm + "mm_RAW.jpg";
                        writeCaptureResult(job.requestId, jpg, name, "image/jpeg");
                        notifyNativePhotoReady(job.requestId, true, "");
                    } catch (Exception e) {
                        notifyNativePhotoReady(job.requestId, false, "RAW_RAM_FALLBACK: " + e.getMessage());
                    } finally {
                        readySnaps.clear();
                        readyRes.clear();
                    }
                }
            });
        }

        private void configurePreviewTransform(final int viewW, final int viewH, final int previewW, final int previewH, final boolean isFront) {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    if (nativePreviewView == null || viewW <= 0 || viewH <= 0 || previewW <= 0 || previewH <= 0) return;
                    int rotation = Surface.ROTATION_0;
                    try {
                        rotation = getWindowManager().getDefaultDisplay().getRotation();
                    } catch (Exception ignored) {}

                    float centerX = viewW * 0.5f;
                    float centerY = viewH * 0.5f;
                    float rectL = 0f, rectT = 0f, rectW = viewW, rectH = viewH;

                    float[] norm = previewRectNorm;
                    if (norm != null && norm.length == 4 && norm[2] > 0.05f && norm[3] > 0.05f) {
                        rectL = norm[0] * viewW;
                        rectT = norm[1] * viewH;
                        rectW = norm[2] * viewW;
                        rectH = norm[3] * viewH;
                    } else {
                        // Fit exact target aspect ratio inside viewport (ZERO unwanted CENTER_CROP!)
                        boolean isPortrait = viewH >= viewW;
                        float targetRatio;
                        String ar = curAspectRatio;
                        if ("4:3".equals(ar)) targetRatio = isPortrait ? 3f / 4f : 4f / 3f;
                        else if ("3:2".equals(ar)) targetRatio = isPortrait ? 2f / 3f : 3f / 2f;
                        else if ("16:9".equals(ar)) targetRatio = isPortrait ? 9f / 16f : 16f / 9f;
                        else if ("1:1".equals(ar)) targetRatio = 1f;
                        else {
                            float hi = Math.max(previewW, previewH);
                            float lo = Math.min(previewW, previewH);
                            targetRatio = isPortrait ? (lo / Math.max(1f, hi)) : (hi / Math.max(1f, lo));
                        }
                        float viewRatio = (float) viewW / Math.max(1f, viewH);
                        if (viewRatio > targetRatio) {
                            rectH = viewH;
                            rectW = rectH * targetRatio;
                        } else {
                            rectW = viewW;
                            rectH = rectW / targetRatio;
                        }
                        rectL = (viewW - rectW) * 0.5f;
                        rectT = (viewH - rectH) * 0.5f;
                    }

                    float frameCX = rectL + rectW * 0.5f;
                    float frameCY = rectT + rectH * 0.5f;

                    Matrix matrix = new Matrix();
                    RectF viewRect = new RectF(0, 0, viewW, viewH);
                    if (rotation == Surface.ROTATION_90 || rotation == Surface.ROTATION_270) {
                        RectF bufferRect = new RectF(0, 0, previewW, previewH);
                        bufferRect.offset(centerX - bufferRect.centerX(), centerY - bufferRect.centerY());
                        matrix.setRectToRect(viewRect, bufferRect, Matrix.ScaleToFit.FILL);
                        float scale = Math.max(rectW / previewW, rectH / previewH);
                        matrix.postScale(scale, scale, centerX, centerY);
                        matrix.postRotate(90 * (rotation - 2), centerX, centerY);
                    } else {
                        RectF bufferRect = new RectF(0, 0, previewH, previewW);
                        bufferRect.offset(centerX - bufferRect.centerX(), centerY - bufferRect.centerY());
                        matrix.setRectToRect(viewRect, bufferRect, Matrix.ScaleToFit.FILL);
                        float scale = Math.max(rectW / previewH, rectH / previewW);
                        matrix.postScale(scale, scale, centerX, centerY);
                        if (rotation == Surface.ROTATION_180) {
                            matrix.postRotate(180, centerX, centerY);
                        }
                    }
                    // Camera2 front SurfaceTexture is mirrored by default on TextureView;
                    // postScale(-1f, 1f) un-mirrors it when Mirror Front Camera is OFF.
                    if (isFront) {
                        matrix.postScale(-1f, 1f, centerX, centerY);
                    }
                    matrix.postTranslate(frameCX - centerX, frameCY - centerY);
                    nativePreviewView.setTransform(matrix);
                }
            });
        }

        private StreamConfigurationMap getMaxResStreamMap(CameraCharacteristics cc) {
            if (cc == null || Build.VERSION.SDK_INT < 31) return null;
            try {
                int[] caps = cc.get(CameraCharacteristics.REQUEST_AVAILABLE_CAPABILITIES);
                if (!intArrayContains(caps, CameraMetadata.REQUEST_AVAILABLE_CAPABILITIES_ULTRA_HIGH_RESOLUTION_SENSOR)) {
                    return null;
                }
                return cc.get(CameraCharacteristics.SCALER_STREAM_CONFIGURATION_MAP_MAXIMUM_RESOLUTION);
            } catch (Throwable ignored) {
                return null;
            }
        }

        private Size chooseBestMaxResJpegSize(CameraCharacteristics cc) {
            StreamConfigurationMap maxMap = getMaxResStreamMap(cc);
            if (maxMap == null) return null;
            Size best = null;
            long bestPx = 0L;
            try {
                Size[] std = maxMap.getOutputSizes(ImageFormat.JPEG);
                if (std != null) {
                    for (Size s : std) {
                        long px = (long) s.getWidth() * s.getHeight();
                        if (px > bestPx) {
                            bestPx = px;
                            best = s;
                        }
                    }
                }
                if (Build.VERSION.SDK_INT >= 23) {
                    Size[] hi = maxMap.getHighResolutionOutputSizes(ImageFormat.JPEG);
                    if (hi != null) {
                        for (Size s : hi) {
                            long px = (long) s.getWidth() * s.getHeight();
                            if (px > bestPx) {
                                bestPx = px;
                                best = s;
                            }
                        }
                    }
                }
            } catch (Throwable ignored) {}
            return best;
        }

        private double computeStandardMaxJpegMp(CameraCharacteristics cc) {
            if (cc == null) return 0;
            try {
                StreamConfigurationMap map = cc.get(CameraCharacteristics.SCALER_STREAM_CONFIGURATION_MAP);
                if (map == null) return 0;
                long maxPx = 0L;
                Size[] jpegs = map.getOutputSizes(ImageFormat.JPEG);
                if (jpegs != null) {
                    for (Size s : jpegs) {
                        long px = (long) s.getWidth() * s.getHeight();
                        if (px > maxPx) maxPx = px;
                    }
                }
                if (Build.VERSION.SDK_INT >= 23) {
                    try {
                        Size[] hiJpegs = map.getHighResolutionOutputSizes(ImageFormat.JPEG);
                        if (hiJpegs != null) {
                            for (Size s : hiJpegs) {
                                long px = (long) s.getWidth() * s.getHeight();
                                if (px > maxPx) maxPx = px;
                            }
                        }
                    } catch (Exception ignored) {}
                }
                return maxPx / 1_000_000.0;
            } catch (Exception e) {
                return 0;
            }
        }

        private Size chooseBestJpegSize(StreamConfigurationMap map, boolean includeHighRes) {
            if (map == null) return new Size(1920, 1440);
            Size best = null;
            long bestPx = 0L;
            Size[] stdSizes = map.getOutputSizes(ImageFormat.JPEG);
            if (stdSizes != null) {
                for (Size s : stdSizes) {
                    long px = (long) s.getWidth() * s.getHeight();
                    if (px > bestPx) {
                        bestPx = px;
                        best = s;
                    }
                }
            }
            if (includeHighRes && Build.VERSION.SDK_INT >= 23) {
                try {
                    Size[] hiSizes = map.getHighResolutionOutputSizes(ImageFormat.JPEG);
                    if (hiSizes != null) {
                        for (Size s : hiSizes) {
                            long px = (long) s.getWidth() * s.getHeight();
                            if (px > bestPx) {
                                bestPx = px;
                                best = s;
                            }
                        }
                    }
                } catch (Exception ignored) {}
            }
            return best != null ? best : new Size(1920, 1440);
        }

        private boolean isHighResJpegSize(StreamConfigurationMap map, Size target) {
            if (map == null || target == null || Build.VERSION.SDK_INT < 23) return false;
            Size[] stdSizes = map.getOutputSizes(ImageFormat.JPEG);
            if (stdSizes != null) {
                for (Size s : stdSizes) {
                    if (s.getWidth() == target.getWidth() && s.getHeight() == target.getHeight()) {
                        return false;
                    }
                }
            }
            try {
                Size[] hiSizes = map.getHighResolutionOutputSizes(ImageFormat.JPEG);
                if (hiSizes != null) {
                    for (Size s : hiSizes) {
                        if (s.getWidth() == target.getWidth() && s.getHeight() == target.getHeight()) {
                            return true;
                        }
                    }
                }
            } catch (Exception ignored) {}
            return false;
        }

        private Size chooseBestPreviewSize(StreamConfigurationMap map, Size jpegSize) {
            if (map == null) return new Size(1280, 960);
            Size[] sizes = map.getOutputSizes(SurfaceTexture.class);
            if (sizes == null || sizes.length == 0) return new Size(1280, 960);
            float targetRatio = (float) jpegSize.getWidth() / Math.max(1, jpegSize.getHeight());
            Size best = null;
            long bestArea = 0L;
            for (Size s : sizes) {
                int w = s.getWidth();
                int h = s.getHeight();
                if (w > 1920 || h > 1440) continue;
                float r = (float) w / Math.max(1, h);
                if (Math.abs(r - targetRatio) <= 0.08f) {
                    long area = (long) w * h;
                    if (area > bestArea) {
                        bestArea = area;
                        best = s;
                    }
                }
            }
            if (best != null) return best;
            // Fallback to largest preview <= 1920x1440
            for (Size s : sizes) {
                if (s.getWidth() <= 1920 && s.getHeight() <= 1440) {
                    long area = (long) s.getWidth() * s.getHeight();
                    if (area > bestArea) {
                        bestArea = area;
                        best = s;
                    }
                }
            }
            return best != null ? best : sizes[0];
        }

        private void closeCameraLocked() {
            while (!pendingJobs.isEmpty()) {
                CaptureJob orphan = pendingJobs.poll();
                if (orphan != null && orphan.rawImage != null) {
                    try { orphan.rawImage.close(); } catch (Exception ignored) {}
                    orphan.rawImage = null;
                }
            }
            curSessionHasRaw = false;
            if (activeSession != null) {
                try { activeSession.stopRepeating(); } catch (Exception ignored) {}
                try { activeSession.close(); } catch (Exception ignored) {}
                activeSession = null;
            }
            if (activeDevice != null) {
                try { activeDevice.close(); } catch (Exception ignored) {}
                activeDevice = null;
            }
            if (activeImageReader != null) {
                try { activeImageReader.close(); } catch (Exception ignored) {}
                activeImageReader = null;
            }
            if (activeRawReader != null) {
                try { activeRawReader.close(); } catch (Exception ignored) {}
                activeRawReader = null;
            }
            if (activePreviewSurface != null) {
                try { activePreviewSurface.release(); } catch (Exception ignored) {}
                activePreviewSurface = null;
            }
            if (activeSessionExec != null) {
                try { activeSessionExec.shutdownNow(); } catch (Exception ignored) {}
                activeSessionExec = null;
            }
            activePreviewBuilder = null;
        }

        private void closeCameraAsync() {
            final int gen;
            synchronized (camLock) {
                gen = ++openGeneration;
            }
            if (camHandler != null) {
                camHandler.post(new Runnable() {
                    @Override
                    public void run() {
                        synchronized (camLock) {
                            if (gen == openGeneration) {
                                closeCameraLocked();
                            }
                        }
                    }
                });
            }
        }

        private void scheduleOpenLocked(final boolean forceZoomFallback) {
            final int gen = ++openGeneration;
            if (camHandler == null) return;
            camHandler.post(new Runnable() {
                @Override
                public void run() {
                    openCameraOnThread(gen, forceZoomFallback);
                }
            });
        }

        private void applyZoomOnBuilder(CaptureRequest.Builder builder, CameraCharacteristics cc, float zoomRatio) {
            if (builder == null || cc == null) return;
            if (zoomRatio <= 0.01f) zoomRatio = 1.0f;
            if (Build.VERSION.SDK_INT >= 30) {
                Range<Float> range = cc.get(CameraCharacteristics.CONTROL_ZOOM_RATIO_RANGE);
                if (range != null) {
                    float clamped = Math.max(range.getLower(), Math.min(range.getUpper(), zoomRatio));
                    builder.set(CaptureRequest.CONTROL_ZOOM_RATIO, clamped);
                    return;
                }
            }
            Rect active = cc.get(CameraCharacteristics.SENSOR_INFO_ACTIVE_ARRAY_SIZE);
            if (active != null) {
                if (zoomRatio > 1.02f) {
                    int cw = Math.max(1, Math.round(active.width() / zoomRatio));
                    int ch = Math.max(1, Math.round(active.height() / zoomRatio));
                    int left = active.left + (active.width() - cw) / 2;
                    int top = active.top + (active.height() - ch) / 2;
                    builder.set(CaptureRequest.SCALER_CROP_REGION, new Rect(left, top, left + cw, top + ch));
                } else {
                    builder.set(CaptureRequest.SCALER_CROP_REGION, active);
                }
            }
        }

        private void openCameraOnThread(final int gen, final boolean forceZoomFallback) {
            synchronized (camLock) {
                if (gen != openGeneration || !nativeCameraWanted) return;
                closeCameraLocked();
            }

            if (ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA)
                    != PackageManager.PERMISSION_GRANTED) {
                emitCameraError("Camera permission not granted");
                return;
            }
            if (nativePreviewView == null || !nativePreviewView.isAvailable()) {
                return;
            }

            final CameraManager mgr = (CameraManager) getSystemService(Context.CAMERA_SERVICE);
            if (mgr == null) {
                emitCameraError("CameraManager unavailable");
                return;
            }

            final String reqMode;
            final String openCamId;
            final String physId;
            final float zoomToUse;
            final String facing;
            final int targetMm;

            synchronized (camLock) {
                facing = curFacing;
                targetMm = curEquiv35mm;
                if (forceZoomFallback) {
                    reqMode = "zoom";
                    openCamId = (curFallbackLogicalId != null && !curFallbackLogicalId.isEmpty())
                        ? curFallbackLogicalId : curCameraId;
                    physId = "";
                    float desired = (float) curEquiv35mm / Math.max(1, curFallbackMainMm);
                    zoomToUse = Math.max(curFallbackMinZoom, Math.min(curFallbackMaxZoom, desired));
                } else if ("physical".equals(curMode) && curPhysicalId != null && !curPhysicalId.isEmpty() && Build.VERSION.SDK_INT >= 28) {
                    reqMode = "physical";
                    openCamId = curCameraId;
                    physId = curPhysicalId;
                    zoomToUse = 1.0f;
                } else if ("zoom".equals(curMode)) {
                    reqMode = "zoom";
                    openCamId = curCameraId;
                    physId = "";
                    zoomToUse = curZoomRatio;
                } else {
                    reqMode = "direct";
                    openCamId = curCameraId;
                    physId = "";
                    zoomToUse = 1.0f;
                }
            }

            final boolean usePhysical = "physical".equals(reqMode);
            final boolean useZoom = "zoom".equals(reqMode);

            try {
                JSONObject opening = new JSONObject();
                opening.put("state", "opening");
                opening.put("cameraId", openCamId);
                opening.put("physicalId", physId);
                opening.put("mode", reqMode);
                opening.put("equiv35mm", targetMm);
                emitCameraState(opening);
            } catch (Exception ignored) {}

            try {
                final CameraCharacteristics openCc = mgr.getCameraCharacteristics(openCamId);
                CameraCharacteristics tCc = openCc;
                if (usePhysical) {
                    try {
                        tCc = mgr.getCameraCharacteristics(physId);
                    } catch (Exception ignored) {
                        tCc = openCc;
                    }
                }
                final CameraCharacteristics targetCc = tCc;
                StreamConfigurationMap map = targetCc.get(CameraCharacteristics.SCALER_STREAM_CONFIGURATION_MAP);
                if (map == null) {
                    map = openCc.get(CameraCharacteristics.SCALER_STREAM_CONFIGURATION_MAP);
                }
                final boolean skipHighRes;
                final boolean wantMaxRes;
                final boolean skipMaxRes;
                synchronized (camLock) {
                    skipHighRes = curSkipHighRes;
                    wantMaxRes = curWantMaxRes;
                    skipMaxRes = curSkipMaxRes;
                }
                final boolean wantRawSession;
                synchronized (camLock) {
                    wantRawSession = curEnableRaw && (supportsRawCamera(targetCc) || supportsRawCamera(openCc));
                }
                final Size stdJpegSize = chooseBestJpegSize(map, !skipHighRes);
                final Size maxResJpegSize = (wantMaxRes && !skipMaxRes) ? chooseBestMaxResJpegSize(targetCc) : null;
                final long stdPx = (long) stdJpegSize.getWidth() * stdJpegSize.getHeight();
                final long maxResPx = maxResJpegSize != null ? ((long) maxResJpegSize.getWidth() * maxResJpegSize.getHeight()) : 0L;
                boolean canTryMaxRes = maxResJpegSize != null && maxResPx > stdPx + 2_000_000L;
                Size pickedRawSize = null;
                boolean rawIsMaxRes = false;
                if (wantRawSession) {
                    if (canTryMaxRes) {
                        Size mrRaw = chooseLargestRawSize(getMaxResStreamMap(targetCc));
                        if (mrRaw != null) {
                            pickedRawSize = mrRaw;
                            rawIsMaxRes = true;
                        } else {
                            // Avoid mixing default RAW_SENSOR with max-res JPEG on RAW+JPG
                            canTryMaxRes = false;
                        }
                    }
                    if (pickedRawSize == null) {
                        pickedRawSize = chooseLargestRawSize(map);
                    }
                }
                final boolean sessionMaxRes = canTryMaxRes;
                final Size jpegSize = sessionMaxRes ? maxResJpegSize : stdJpegSize;
                final boolean usedHighRes = !sessionMaxRes && !skipHighRes && isHighResJpegSize(map, jpegSize);
                final Size previewSize = chooseBestPreviewSize(map, jpegSize);
                final Size rawSize = pickedRawSize;
                final boolean sessionRawIsMaxRes = rawIsMaxRes;
                final boolean sessionHasRaw = rawSize != null;

                final ImageReader reader = ImageReader.newInstance(
                    jpegSize.getWidth(), jpegSize.getHeight(), ImageFormat.JPEG, sessionMaxRes ? 2 : (usedHighRes ? 4 : 6)
                );
                reader.setOnImageAvailableListener(new ImageReader.OnImageAvailableListener() {
                    @Override
                    public void onImageAvailable(ImageReader r) {
                        Image image = null;
                        try {
                            image = r.acquireNextImage();
                            if (image == null) return;
                            ByteBuffer buffer = image.getPlanes()[0].getBuffer();
                            final byte[] bytes = new byte[buffer.remaining()];
                            buffer.get(bytes);
                            image.close();
                            image = null;

                            final CaptureJob job;
                            final List<byte[]> readyFrames;
                            final CaptureJob rawReadyJob;

                            synchronized (camLock) {
                                CaptureJob matched = null;
                                for (CaptureJob cand : pendingJobs) {
                                    if ("raw".equals(cand.mode)) {
                                        if ("raw+jpg".equals(cand.rawFormat) && cand.rawJpegBytes == null) {
                                            matched = cand;
                                            break;
                                        }
                                    } else {
                                        matched = cand;
                                        break;
                                    }
                                }
                                if (matched == null) return;
                                job = matched;

                                if ("raw".equals(job.mode)) {
                                    job.rawJpegBytes = bytes;
                                    rawReadyJob = job;
                                    readyFrames = null;
                                } else if (job.expectedFrames > 1) {
                                    rawReadyJob = null;
                                    job.frames.add(bytes);
                                    if (job.frames.size() < job.expectedFrames) {
                                        return;
                                    }
                                    readyFrames = new ArrayList<>(job.frames);
                                    job.frames.clear();
                                    pendingJobs.remove(job);
                                } else {
                                    rawReadyJob = null;
                                    readyFrames = null;
                                    pendingJobs.remove(job);
                                }
                            }

                            if (rawReadyJob != null) {
                                tryFinalizeRawCapture(rawReadyJob);
                                return;
                            }

                            if (readyFrames == null) {
                                submitProcTask(job.requestId, new Runnable() {
                                    @Override
                                    public void run() {
                                        try {
                                            byte[] finalBytes = processSingleJpegBytes(bytes, job.wantDetail, job.isSelfie, job.wantPortrait);
                                            String stamp = new SimpleDateFormat("yyyyMMdd_HHmmss", Locale.US).format(new Date());
                                            String name = "IMG_" + stamp + "_" + job.equiv35mm + "mm.jpg";
                                            writeCaptureResult(job.requestId, finalBytes, name, "image/jpeg");
                                            notifyNativePhotoReady(job.requestId, true, "");
                                        } catch (Exception e) {
                                            notifyNativePhotoReady(job.requestId, false, e.getMessage());
                                        }
                                    }
                                });
                            } else {
                                final String procMode = job.mode;
                                submitProcTask(job.requestId, new Runnable() {
                                    @Override
                                    public void run() {
                                        try {
                                            byte[] outBytes;
                                            if ("combo".equals(procMode)) {
                                                outBytes = processCombinedJpegBurst(job, readyFrames);
                                            } else if ("hdr".equals(procMode)) {
                                                outBytes = applyPortraitBokehIfEnabled(mergeHdrFrames(readyFrames, job.wantDetail, job.isSelfie), job.wantPortrait);
                                            } else if ("denoise".equals(procMode)) {
                                                outBytes = applyPortraitBokehIfEnabled(mergeDenoiseFrames(readyFrames, job.wantDetail, job.isSelfie), job.wantPortrait);
                                            } else {
                                                byte[] best = readyFrames.get(0);
                                                double bestScore = -1.0;
                                                for (byte[] frame : readyFrames) {
                                                    double s = scoreJpegSharpness(frame);
                                                    if (s > bestScore) {
                                                        bestScore = s;
                                                        best = frame;
                                                    }
                                                }
                                                outBytes = processSingleJpegBytes(best, job.wantDetail, job.isSelfie, job.wantPortrait);
                                            }
                                            String stamp = new SimpleDateFormat("yyyyMMdd_HHmmss", Locale.US).format(new Date());
                                            String name = "IMG_" + stamp + "_" + job.equiv35mm + "mm.jpg";
                                            writeCaptureResult(job.requestId, outBytes, name, "image/jpeg");
                                            notifyNativePhotoReady(job.requestId, true, "");
                                        } catch (Exception e) {
                                            notifyNativePhotoReady(job.requestId, false, e.getMessage());
                                        }
                                    }
                                });
                            }
                        } catch (Exception e) {
                            String reqId = null;
                            synchronized (camLock) {
                                CaptureJob failed = pendingJobs.poll();
                                if (failed != null) {
                                    reqId = failed.requestId;
                                    if (failed.rawImage != null) {
                                        try { failed.rawImage.close(); } catch (Exception ignored) {}
                                    }
                                }
                            }
                            if (reqId != null) notifyNativePhotoReady(reqId, false, e.getMessage());
                        } finally {
                            if (image != null) {
                                try { image.close(); } catch (Exception ignored) {}
                            }
                        }
                    }
                }, camHandler);

                final ImageReader rawReader = sessionHasRaw
                    ? ImageReader.newInstance(
                        rawSize.getWidth(),
                        rawSize.getHeight(),
                        ImageFormat.RAW_SENSOR,
                        sessionRawIsMaxRes ? 2 : 3
                    )
                    : null;
                if (rawReader != null) {
                    rawReader.setOnImageAvailableListener(new ImageReader.OnImageAvailableListener() {
                        @Override
                        public void onImageAvailable(ImageReader r) {
                            Image img = null;
                            try {
                                img = r.acquireNextImage();
                                if (img == null) return;
                                CaptureJob rawJob = null;
                                CaptureJob rawToJpgJob = null;
                                synchronized (camLock) {
                                    for (CaptureJob cand : pendingJobs) {
                                        if ("raw".equals(cand.mode) && cand.rawImage == null) {
                                            rawJob = cand;
                                            break;
                                        }
                                        if (isRawToJpgMode(cand.mode) && cand.rawFrames.size() < cand.expectedFrames) {
                                            rawToJpgJob = cand;
                                            break;
                                        }
                                    }
                                    if (rawJob != null) {
                                        rawJob.rawImage = img;
                                        img = null;
                                    }
                                }
                                if (rawJob != null) {
                                    tryFinalizeRawCapture(rawJob);
                                    return;
                                }
                                if (rawToJpgJob != null) {
                                    RawFrameSnapshot snap = copyRawImageToRamSnapshot(img);
                                    try { img.close(); } catch (Exception ignored) {}
                                    img = null;
                                    if (snap == null) {
                                        synchronized (camLock) {
                                            pendingJobs.remove(rawToJpgJob);
                                            rawToJpgJob.rawFrames.clear();
                                            rawToJpgJob.rawResults.clear();
                                        }
                                        notifyNativePhotoReady(rawToJpgJob.requestId, false, "RAW_RAM_FALLBACK: Failed to copy RAW buffer");
                                        return;
                                    }
                                    synchronized (camLock) {
                                        rawToJpgJob.rawFrames.add(snap);
                                    }
                                    tryFinalizeRawToJpeg(rawToJpgJob);
                                    return;
                                }
                                img.close();
                                img = null;
                            } catch (Exception e) {
                                if (img != null) {
                                    try { img.close(); } catch (Exception ignored) {}
                                }
                            }
                        }
                    }, camHandler);
                }

                synchronized (camLock) {
                    if (gen != openGeneration || !nativeCameraWanted) {
                        reader.close();
                        if (rawReader != null) rawReader.close();
                        return;
                    }
                    activeImageReader = reader;
                    activeRawReader = rawReader;
                    curSessionHasRaw = sessionHasRaw;
                    curSessionMaxRes = sessionMaxRes;
                    curSessionRawIsMaxRes = sessionRawIsMaxRes;
                    curRawSize = rawSize;
                    curOpenChars = openCc;
                    curTargetChars = targetCc;
                    curPreviewSize = previewSize;
                    curJpegSize = jpegSize;
                }

                mgr.openCamera(openCamId, new CameraDevice.StateCallback() {
                    @Override
                    public void onOpened(@NonNull final CameraDevice camera) {
                        synchronized (camLock) {
                            if (gen != openGeneration || !nativeCameraWanted) {
                                camera.close();
                                return;
                            }
                            activeDevice = camera;
                        }
                        try {
                            SurfaceTexture st = nativePreviewView.getSurfaceTexture();
                            if (st == null) {
                                emitCameraError("Preview surface unavailable");
                                return;
                            }
                            st.setDefaultBufferSize(previewSize.getWidth(), previewSize.getHeight());
                            configurePreviewTransform(
                                nativePreviewView.getWidth(),
                                nativePreviewView.getHeight(),
                                previewSize.getWidth(),
                                previewSize.getHeight(),
                                "user".equals(facing) && !mirrorFrontCamera
                            );
                            final Surface previewSurface = new Surface(st);
                            final Surface captureSurface = reader.getSurface();
                            final Surface rawSurface = rawReader != null ? rawReader.getSurface() : null;
                            synchronized (camLock) {
                                activePreviewSurface = previewSurface;
                            }

                            final CameraCaptureSession.StateCallback sessionCb = new CameraCaptureSession.StateCallback() {
                                @Override
                                public void onConfigured(@NonNull CameraCaptureSession session) {
                                    synchronized (camLock) {
                                        if (gen != openGeneration || !nativeCameraWanted) {
                                            try { session.close(); } catch (Exception ignored) {}
                                            return;
                                        }
                                        activeSession = session;
                                    }
                                    try {
                                        CaptureRequest.Builder previewBuilder = camera.createCaptureRequest(CameraDevice.TEMPLATE_PREVIEW);
                                        previewBuilder.addTarget(previewSurface);
                                        JSONObject sJson;
                                        JSONObject cJson;
                                        synchronized (camLock) {
                                            sJson = curSettingsJson;
                                            cJson = curCompJson;
                                            activePreviewBuilder = previewBuilder;
                                        }
                                        applyControlsToBuilder(previewBuilder, openCc, targetCc, facing, sJson, cJson, false, "off", null, null);
                                        if (useZoom) {
                                            applyZoomOnBuilder(previewBuilder, openCc, zoomToUse);
                                        }

                                        session.setRepeatingRequest(
                                            previewBuilder.build(),
                                            previewCaptureCallback,
                                            camHandler
                                        );

                                        JSONObject info = new JSONObject();
                                        info.put("state", "streaming");
                                        info.put("cameraId", openCamId);
                                        info.put("physicalId", physId);
                                        info.put("mode", reqMode);
                                        info.put("equiv35mm", targetMm);
                                        info.put("zoomRatio", zoomToUse);
                                        info.put("previewWidth", previewSize.getWidth());
                                        info.put("previewHeight", previewSize.getHeight());
                                        info.put("jpegWidth", jpegSize.getWidth());
                                        info.put("jpegHeight", jpegSize.getHeight());
                                        info.put("maxResActive", sessionMaxRes);
                                        info.put("capabilities", buildCapabilitiesJson(targetCc, openCc));
                                        float[] fArr = targetCc.get(CameraCharacteristics.LENS_INFO_AVAILABLE_FOCAL_LENGTHS);
                                        if (fArr != null && fArr.length > 0) {
                                            info.put("focalMm", fArr[0]);
                                        }
                                        emitCameraState(info);
                                    } catch (Exception e) {
                                        if (!forceZoomFallback) {
                                            synchronized (camLock) { scheduleOpenLocked(true); }
                                        } else {
                                            emitCameraError("Preview failed: " + e.getMessage());
                                        }
                                    }
                                }

                                @Override
                                public void onConfigureFailed(@NonNull CameraCaptureSession session) {
                                    if (gen != openGeneration) return;
                                    if (sessionHasRaw) {
                                        synchronized (camLock) {
                                            curEnableRaw = false;
                                            scheduleOpenLocked(forceZoomFallback);
                                        }
                                    } else if (sessionMaxRes) {
                                        synchronized (camLock) {
                                            curSkipMaxRes = true;
                                            scheduleOpenLocked(forceZoomFallback);
                                        }
                                    } else if (usedHighRes) {
                                        synchronized (camLock) {
                                            curSkipHighRes = true;
                                            scheduleOpenLocked(forceZoomFallback);
                                        }
                                    } else if (!forceZoomFallback && (usePhysical || "direct".equals(reqMode))) {
                                        synchronized (camLock) { scheduleOpenLocked(true); }
                                    } else {
                                        emitCameraError("Camera session configuration failed");
                                    }
                                }
                            };

                            if (usePhysical && Build.VERSION.SDK_INT >= 28) {
                                List<OutputConfiguration> configs = new ArrayList<>();
                                OutputConfiguration pCfg = new OutputConfiguration(previewSurface);
                                pCfg.setPhysicalCameraId(physId);
                                configs.add(pCfg);
                                OutputConfiguration cCfg = new OutputConfiguration(captureSurface);
                                cCfg.setPhysicalCameraId(physId);
                                configs.add(cCfg);
                                if (rawSurface != null) {
                                    OutputConfiguration rCfg = new OutputConfiguration(rawSurface);
                                    rCfg.setPhysicalCameraId(physId);
                                    configs.add(rCfg);
                                }
                                ExecutorService exec = Executors.newSingleThreadExecutor();
                                synchronized (camLock) { activeSessionExec = exec; }
                                SessionConfiguration sc = new SessionConfiguration(
                                    SessionConfiguration.SESSION_REGULAR,
                                    configs,
                                    exec,
                                    sessionCb
                                );
                                camera.createCaptureSession(sc);
                            } else {
                                List<Surface> surfaces = new ArrayList<>();
                                surfaces.add(previewSurface);
                                surfaces.add(captureSurface);
                                if (rawSurface != null) surfaces.add(rawSurface);
                                camera.createCaptureSession(surfaces, sessionCb, camHandler);
                            }
                        } catch (Exception e) {
                            if (!forceZoomFallback) {
                                synchronized (camLock) { scheduleOpenLocked(true); }
                            } else {
                                emitCameraError("Session start error: " + e.getMessage());
                            }
                        }
                    }

                    @Override
                    public void onDisconnected(@NonNull CameraDevice camera) {
                        camera.close();
                        synchronized (camLock) {
                            if (activeDevice == camera) activeDevice = null;
                        }
                    }

                    @Override
                    public void onError(@NonNull CameraDevice camera, int error) {
                        camera.close();
                        synchronized (camLock) {
                            if (activeDevice == camera) activeDevice = null;
                        }
                        if (gen != openGeneration) return;
                        if (!forceZoomFallback && (usePhysical || "direct".equals(reqMode))) {
                            synchronized (camLock) { scheduleOpenLocked(true); }
                        } else {
                            emitCameraError("Camera2 error code " + error);
                        }
                    }
                }, camHandler);
            } catch (Exception e) {
                if (!forceZoomFallback && (usePhysical || "direct".equals(reqMode))) {
                    synchronized (camLock) { scheduleOpenLocked(true); }
                } else {
                    emitCameraError("Cannot open lens: " + e.getMessage());
                }
            }
        }

        private int computeJpegOrientation(CameraCharacteristics cc) {
            Integer sensorObj = cc == null ? null : cc.get(CameraCharacteristics.SENSOR_ORIENTATION);
            int sensor = sensorObj == null ? 90 : sensorObj;
            Integer facing = cc == null ? null : cc.get(CameraCharacteristics.LENS_FACING);
            int displayRot = 0;
            try {
                int rot = ((Activity) MainActivity.this).getWindowManager().getDefaultDisplay().getRotation();
                if (rot == Surface.ROTATION_90) displayRot = 90;
                else if (rot == Surface.ROTATION_180) displayRot = 180;
                else if (rot == Surface.ROTATION_270) displayRot = 270;
            } catch (Exception ignored) {}
            if (facing != null && facing == CameraCharacteristics.LENS_FACING_FRONT) {
                return (sensor + displayRot) % 360;
            }
            return (sensor - displayRot + 360) % 360;
        }

        private static class SaveSession {
            OutputStream stream;
            Uri uri;
            File legacyFile;
            String folder;
            String filename;
            boolean isImage;
        }

        private static class SensorCandidate {
            String cameraId;
            String physicalId;
            String facing;
            int equiv35mm;
            float focalMm;
            boolean hasFlash;
            boolean supportsRaw;
            boolean supportsMaxRes;
            double maxResMp;
            int maxResWidth;
            int maxResHeight;
            float minZoom;
            float maxZoom;
            double maxMp;
            String mode; // "direct" | "physical" | "logical" | "zoom"
            float zoomRatio;
            String logicalFallbackId;
            int logicalMainMm;
            float logicalMinZoom;
            float logicalMaxZoom;
        }

        private int modeRank(String mode) {
            if ("direct".equals(mode)) return 4;
            if ("physical".equals(mode)) return 3;
            if ("logical".equals(mode)) return 2;
            return 1;
        }

        private class FilmSimBridge {
            private final Context context;
            private final Map<String, SaveSession> sessions = new HashMap<>();

            FilmSimBridge(Context context) {
                this.context = context.getApplicationContext();
            }

            private Integer computeEquiv35mmOrNull(CameraCharacteristics cc) {
                try {
                    float[] focals = cc.get(CameraCharacteristics.LENS_INFO_AVAILABLE_FOCAL_LENGTHS);
                    SizeF sensor = cc.get(CameraCharacteristics.SENSOR_INFO_PHYSICAL_SIZE);
                    if (focals != null && focals.length > 0 && sensor != null) {
                        float diag = (float) Math.hypot(sensor.getWidth(), sensor.getHeight());
                        if (diag > 0.5f && focals[0] > 0.5f) {
                            return Math.max(10, Math.min(400, Math.round(focals[0] * (43.2666f / diag))));
                        }
                    }
                } catch (Exception ignored) {}
                return null;
            }

            private boolean supportsColorJpeg(CameraCharacteristics cc) {
                try {
                    StreamConfigurationMap map = cc.get(CameraCharacteristics.SCALER_STREAM_CONFIGURATION_MAP);
                    if (map == null) return false;
                    Size[] jpegs = map.getOutputSizes(ImageFormat.JPEG);
                    if (jpegs == null || jpegs.length == 0) return false;
                    int[] caps = cc.get(CameraCharacteristics.REQUEST_AVAILABLE_CAPABILITIES);
                    if (caps != null) {
                        boolean hasBackward = false;
                        boolean isOnlyDepth = false;
                        for (int c : caps) {
                            if (c == CameraCharacteristics.REQUEST_AVAILABLE_CAPABILITIES_BACKWARD_COMPATIBLE) {
                                hasBackward = true;
                            }
                            if (c == CameraCharacteristics.REQUEST_AVAILABLE_CAPABILITIES_DEPTH_OUTPUT) {
                                isOnlyDepth = true;
                            }
                        }
                        if (isOnlyDepth && !hasBackward) return false;
                    }
                    return true;
                } catch (Exception e) {
                    return false;
                }
            }

            private double computeMaxJpegMp(CameraCharacteristics cc) {
                return computeStandardMaxJpegMp(cc);
            }

            private void populateMaxResInfo(SensorCandidate sc, CameraCharacteristics cc) {
                Size maxRes = chooseBestMaxResJpegSize(cc);
                if (maxRes != null) {
                    double mp = (double) maxRes.getWidth() * maxRes.getHeight() / 1_000_000.0;
                    if (mp > sc.maxMp + 2.0) {
                        sc.supportsMaxRes = true;
                        sc.maxResMp = Math.round(mp * 10.0) / 10.0;
                        sc.maxResWidth = maxRes.getWidth();
                        sc.maxResHeight = maxRes.getHeight();
                    }
                }
            }

            private String inferRole(String facing, int mm) {
                if ("user".equals(facing)) return "front";
                if (mm <= 18) return "ultrawide";
                if (mm >= 100) return "periscope";
                if (mm >= 42) return "tele";
                return "wide";
            }

            private void putCandidate(Map<String, SensorCandidate> bestByKey, SensorCandidate cand) {
                String key = cand.facing + ":" + Math.round(cand.equiv35mm / 3.0f);
                SensorCandidate prev = bestByKey.get(key);
                if (prev == null) {
                    bestByKey.put(key, cand);
                    return;
                }
                int rNew = modeRank(cand.mode);
                int rPrev = modeRank(prev.mode);
                if (rNew > rPrev) {
                    bestByKey.put(key, cand);
                } else if (rNew == rPrev && cand.maxMp > prev.maxMp + 1.0) {
                    bestByKey.put(key, cand);
                } else if (rNew == rPrev && Math.abs(cand.maxMp - prev.maxMp) <= 1.0 && cand.hasFlash && !prev.hasFlash) {
                    bestByKey.put(key, cand);
                }
            }

            @JavascriptInterface
            public boolean hasCameraPermission() {
                return ContextCompat.checkSelfPermission(
                    context, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED;
            }

            @JavascriptInterface
            public void requestCameraPermission() {
                runOnUiThread(new Runnable() {
                    @Override
                    public void run() {
                        requestRuntimePermissions();
                    }
                });
            }

            @JavascriptInterface
            public void openAppSettings() {
                runOnUiThread(new Runnable() {
                    @Override
                    public void run() {
                        try {
                            Intent intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
                            intent.setData(Uri.fromParts("package", getPackageName(), null));
                            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                            startActivity(intent);
                        } catch (Exception ignored) {}
                    }
                });
            }

            @JavascriptInterface
            public String getCameraSensors() {
                JSONArray list = new JSONArray();
                try {
                    CameraManager mgr = (CameraManager) context.getSystemService(Context.CAMERA_SERVICE);
                    if (mgr == null) return "[]";
                    String[] publicArr = mgr.getCameraIdList();
                    Set<String> publicIds = new HashSet<>(Arrays.asList(publicArr));

                    // Find primary rear logical camera for zoom fallback metadata
                    String rearLogicalId = "0";
                    int rearLogicalMainMm = 24;
                    float rearLogicalMinZoom = 1.0f;
                    float rearLogicalMaxZoom = 1.0f;
                    boolean rearLogicalFlash = true;

                    for (String camId : publicArr) {
                        try {
                            CameraCharacteristics cc = mgr.getCameraCharacteristics(camId);
                            Integer lf = cc.get(CameraCharacteristics.LENS_FACING);
                            if (lf == null || lf != CameraCharacteristics.LENS_FACING_BACK) continue;
                            Integer mmObj = computeEquiv35mmOrNull(cc);
                            rearLogicalId = camId;
                            rearLogicalMainMm = mmObj != null ? mmObj : 24;
                            rearLogicalFlash = Boolean.TRUE.equals(cc.get(CameraCharacteristics.FLASH_INFO_AVAILABLE));
                            if (Build.VERSION.SDK_INT >= 30) {
                                Range<Float> zRange = cc.get(CameraCharacteristics.CONTROL_ZOOM_RATIO_RANGE);
                                if (zRange != null) {
                                    rearLogicalMinZoom = zRange.getLower();
                                    rearLogicalMaxZoom = zRange.getUpper();
                                }
                            } else {
                                Float maxDig = cc.get(CameraCharacteristics.SCALER_AVAILABLE_MAX_DIGITAL_ZOOM);
                                if (maxDig != null) rearLogicalMaxZoom = maxDig;
                            }
                            break;
                        } catch (Exception ignored) {}
                    }

                    Map<String, SensorCandidate> bestByKey = new LinkedHashMap<>();

                    // 1. Inspect all public Camera2 IDs AND their physical sub-cameras
                    for (String camId : publicArr) {
                        try {
                            CameraCharacteristics cc = mgr.getCameraCharacteristics(camId);
                            Integer lensFacing = cc.get(CameraCharacteristics.LENS_FACING);
                            if (lensFacing == null || lensFacing == CameraCharacteristics.LENS_FACING_EXTERNAL) continue;
                            String facing = lensFacing == CameraCharacteristics.LENS_FACING_FRONT ? "user" : "environment";
                            boolean hasFlash = Boolean.TRUE.equals(cc.get(CameraCharacteristics.FLASH_INFO_AVAILABLE));
                            float minZoom = 1.0f;
                            float maxZoom = 1.0f;
                            if (Build.VERSION.SDK_INT >= 30) {
                                Range<Float> zRange = cc.get(CameraCharacteristics.CONTROL_ZOOM_RATIO_RANGE);
                                if (zRange != null) {
                                    minZoom = zRange.getLower();
                                    maxZoom = zRange.getUpper();
                                }
                            } else {
                                Float maxDig = cc.get(CameraCharacteristics.SCALER_AVAILABLE_MAX_DIGITAL_ZOOM);
                                if (maxDig != null) maxZoom = maxDig;
                            }

                            Set<String> physicalIds = Build.VERSION.SDK_INT >= 28 ? cc.getPhysicalCameraIds() : Collections.<String>emptySet();
                            if (physicalIds != null && !physicalIds.isEmpty()) {
                                for (String physId : physicalIds) {
                                    try {
                                        CameraCharacteristics pcc = mgr.getCameraCharacteristics(physId);
                                        if (!supportsColorJpeg(pcc)) continue;
                                        Integer pMmObj = computeEquiv35mmOrNull(pcc);
                                        if (pMmObj == null) continue;
                                        float[] pFocals = pcc.get(CameraCharacteristics.LENS_INFO_AVAILABLE_FOCAL_LENGTHS);
                                        float pFocalMm = (pFocals != null && pFocals.length > 0) ? pFocals[0] : 4.2f;
                                        double mp = computeMaxJpegMp(pcc);
                                        boolean isPublicDirect = publicIds.contains(physId);

                                        SensorCandidate sc = new SensorCandidate();
                                        sc.cameraId = isPublicDirect ? physId : camId;
                                        sc.physicalId = isPublicDirect ? "" : physId;
                                        sc.mode = isPublicDirect ? "direct" : "physical";
                                        sc.facing = facing;
                                        sc.equiv35mm = pMmObj;
                                        sc.focalMm = pFocalMm;
                                        sc.hasFlash = hasFlash || Boolean.TRUE.equals(pcc.get(CameraCharacteristics.FLASH_INFO_AVAILABLE));
                                        sc.supportsRaw = supportsRawCamera(pcc);
                                        sc.minZoom = minZoom;
                                        sc.maxZoom = maxZoom;
                                        sc.maxMp = mp;
                                        populateMaxResInfo(sc, pcc);
                                        sc.zoomRatio = 1.0f;
                                        sc.logicalFallbackId = camId;
                                        sc.logicalMainMm = computeEquiv35mmOrNull(cc) != null ? computeEquiv35mmOrNull(cc) : rearLogicalMainMm;
                                        sc.logicalMinZoom = minZoom;
                                        sc.logicalMaxZoom = maxZoom;
                                        putCandidate(bestByKey, sc);
                                    } catch (Exception ignored) {}
                                }
                            }

                            if (supportsColorJpeg(cc)) {
                                Integer mmObj = computeEquiv35mmOrNull(cc);
                                if (mmObj != null) {
                                    float[] focals = cc.get(CameraCharacteristics.LENS_INFO_AVAILABLE_FOCAL_LENGTHS);
                                    float focalMm = (focals != null && focals.length > 0) ? focals[0] : 4.2f;
                                    SensorCandidate sc = new SensorCandidate();
                                    sc.cameraId = camId;
                                    sc.physicalId = "";
                                    sc.mode = (physicalIds != null && !physicalIds.isEmpty()) ? "logical" : "direct";
                                    sc.facing = facing;
                                    sc.equiv35mm = mmObj;
                                    sc.focalMm = focalMm;
                                    sc.hasFlash = hasFlash;
                                    sc.supportsRaw = supportsRawCamera(cc);
                                    sc.minZoom = minZoom;
                                    sc.maxZoom = maxZoom;
                                    sc.maxMp = computeMaxJpegMp(cc);
                                    populateMaxResInfo(sc, cc);
                                    sc.zoomRatio = 1.0f;
                                    sc.logicalFallbackId = "environment".equals(facing) ? rearLogicalId : camId;
                                    sc.logicalMainMm = "environment".equals(facing) ? rearLogicalMainMm : mmObj;
                                    sc.logicalMinZoom = "environment".equals(facing) ? rearLogicalMinZoom : minZoom;
                                    sc.logicalMaxZoom = "environment".equals(facing) ? rearLogicalMaxZoom : maxZoom;
                                    putCandidate(bestByKey, sc);
                                }
                            }
                        } catch (Exception ignored) {}
                    }

                    // 2. Probe OEM hidden standalone Camera2 IDs (Samsung/Xiaomi/OnePlus/Vivo)
                    String[] hiddenProbe = new String[]{
                        "0", "1", "2", "3", "4", "5", "6", "7", "8", "9",
                        "20", "21", "22", "23", "24", "25", "40", "50", "52", "54", "60", "61", "62", "63"
                    };
                    for (String probeId : hiddenProbe) {
                        if (publicIds.contains(probeId)) continue;
                        try {
                            CameraCharacteristics hcc = mgr.getCameraCharacteristics(probeId);
                            Integer lf = hcc.get(CameraCharacteristics.LENS_FACING);
                            if (lf == null || lf == CameraCharacteristics.LENS_FACING_EXTERNAL) continue;
                            if (!supportsColorJpeg(hcc)) continue;
                            Integer hMmObj = computeEquiv35mmOrNull(hcc);
                            if (hMmObj == null) continue;
                            double mp = computeMaxJpegMp(hcc);
                            if (mp < 2.0) continue; // Skip tiny depth/IR auxiliary sensors
                            String facing = lf == CameraCharacteristics.LENS_FACING_FRONT ? "user" : "environment";
                            float[] hFocals = hcc.get(CameraCharacteristics.LENS_INFO_AVAILABLE_FOCAL_LENGTHS);
                            float hFocalMm = (hFocals != null && hFocals.length > 0) ? hFocals[0] : 4.2f;

                            SensorCandidate sc = new SensorCandidate();
                            sc.cameraId = probeId;
                            sc.physicalId = "";
                            sc.mode = "direct";
                            sc.facing = facing;
                            sc.equiv35mm = hMmObj;
                            sc.focalMm = hFocalMm;
                            sc.hasFlash = "environment".equals(facing) && rearLogicalFlash;
                            sc.supportsRaw = supportsRawCamera(hcc);
                            sc.minZoom = 1.0f;
                            sc.maxZoom = 1.0f;
                            sc.maxMp = mp;
                            populateMaxResInfo(sc, hcc);
                            sc.zoomRatio = 1.0f;
                            sc.logicalFallbackId = "environment".equals(facing) ? rearLogicalId : probeId;
                            sc.logicalMainMm = "environment".equals(facing) ? rearLogicalMainMm : hMmObj;
                            sc.logicalMinZoom = "environment".equals(facing) ? rearLogicalMinZoom : 1.0f;
                            sc.logicalMaxZoom = "environment".equals(facing) ? rearLogicalMaxZoom : 1.0f;
                            putCandidate(bestByKey, sc);
                        } catch (Exception ignored) {}
                    }

                    // 3. If OEM hides ultrawide behind CONTROL_ZOOM_RATIO < 1.0 (API 30+), expose it cleanly!
                    boolean hasRearUltrawide = false;
                    for (SensorCandidate sc : bestByKey.values()) {
                        if ("environment".equals(sc.facing) && sc.equiv35mm <= 18) {
                            hasRearUltrawide = true;
                            break;
                        }
                    }
                    if (!hasRearUltrawide && rearLogicalMinZoom > 0.1f && rearLogicalMinZoom <= 0.85f) {
                        int uwMm = Math.max(11, Math.round(rearLogicalMainMm * rearLogicalMinZoom));
                        SensorCandidate sc = new SensorCandidate();
                        sc.cameraId = rearLogicalId;
                        sc.physicalId = "";
                        sc.mode = "zoom";
                        sc.facing = "environment";
                        sc.equiv35mm = uwMm;
                        sc.focalMm = rearLogicalMinZoom;
                        sc.hasFlash = rearLogicalFlash;
                        sc.minZoom = rearLogicalMinZoom;
                        sc.maxZoom = rearLogicalMaxZoom;
                        sc.maxMp = 12.0;
                        sc.zoomRatio = rearLogicalMinZoom;
                        sc.logicalFallbackId = rearLogicalId;
                        sc.logicalMainMm = rearLogicalMainMm;
                        sc.logicalMinZoom = rearLogicalMinZoom;
                        sc.logicalMaxZoom = rearLogicalMaxZoom;
                        putCandidate(bestByKey, sc);
                    }

                    for (SensorCandidate sc : bestByKey.values()) {
                        JSONObject obj = new JSONObject();
                        obj.put("cameraId", sc.cameraId);
                        obj.put("physicalId", sc.physicalId == null ? "" : sc.physicalId);
                        obj.put("facing", sc.facing);
                        obj.put("equiv35mm", sc.equiv35mm);
                        obj.put("focalMm", sc.focalMm);
                        obj.put("hasFlash", sc.hasFlash);
                        obj.put("supportsRaw", sc.supportsRaw);
                        obj.put("supportsMaxRes", sc.supportsMaxRes);
                        if (sc.supportsMaxRes) {
                            obj.put("maxResMp", sc.maxResMp);
                            obj.put("maxResWidth", sc.maxResWidth);
                            obj.put("maxResHeight", sc.maxResHeight);
                        }
                        obj.put("minZoom", sc.minZoom);
                        obj.put("maxZoom", sc.maxZoom);
                        obj.put("maxMp", Math.round(sc.maxMp * 10.0) / 10.0);
                        obj.put("role", inferRole(sc.facing, sc.equiv35mm));
                        obj.put("mode", sc.mode);
                        obj.put("zoomRatio", sc.zoomRatio);
                        obj.put("logicalFallbackId", sc.logicalFallbackId);
                        obj.put("logicalMainMm", sc.logicalMainMm);
                        obj.put("logicalMinZoom", sc.logicalMinZoom);
                        obj.put("logicalMaxZoom", sc.logicalMaxZoom);
                        list.put(obj);
                    }
                } catch (Exception ignored) {}
                return list.toString();
            }

            @JavascriptInterface
            public void startNativePreview(
                String cameraId,
                String physicalId,
                String mode,
                float zoomRatio,
                String facing,
                int equiv35mm,
                String logicalFallbackId,
                int logicalMainMm,
                float logicalMinZoom,
                float logicalMaxZoom,
                boolean enableRaw
            ) {
                synchronized (camLock) {
                    nativeCameraWanted = true;
                    curCameraId = (cameraId == null || cameraId.isEmpty()) ? "0" : cameraId;
                    curPhysicalId = physicalId == null ? "" : physicalId;
                    curMode = (mode == null || mode.isEmpty()) ? (curPhysicalId.isEmpty() ? "direct" : "physical") : mode;
                    curZoomRatio = zoomRatio > 0.05f ? zoomRatio : 1.0f;
                    curFacing = "user".equals(facing) ? "user" : "environment";
                    curEquiv35mm = equiv35mm > 0 ? equiv35mm : 24;
                    curFallbackLogicalId = (logicalFallbackId == null || logicalFallbackId.isEmpty()) ? "0" : logicalFallbackId;
                    curFallbackMainMm = logicalMainMm > 0 ? logicalMainMm : 24;
                    curFallbackMinZoom = logicalMinZoom > 0.05f ? logicalMinZoom : 1.0f;
                    curFallbackMaxZoom = logicalMaxZoom >= 1.0f ? logicalMaxZoom : 1.0f;
                    curEnableRaw = enableRaw;
                    curSkipHighRes = false;
                    curSkipMaxRes = false;
                    if (!"environment".equals(curFacing)) nativeTorchEnabled = false;
                }
                setWebViewTransparent(true);
                if (nativePreviewView != null && nativePreviewView.isAvailable()) {
                    synchronized (camLock) {
                        scheduleOpenLocked(false);
                    }
                }
            }

            @JavascriptInterface
            public void stopNativePreview() {
                updateGyroRegistration(false);
                synchronized (camLock) {
                    nativeCameraWanted = false;
                    nativeTorchEnabled = false;
                }
                setNativePreviewFilter("");
                closeCameraAsync();
                setWebViewTransparent(false);
            }

            @JavascriptInterface
            public void setNativePreviewFilter(final String matrixCsv) {
                final TextureView tv = nativePreviewView;
                if (tv == null) return;
                final float[] parsedMatrix;
                if (matrixCsv == null || matrixCsv.trim().isEmpty()) {
                    parsedMatrix = null;
                } else {
                    String[] parts = matrixCsv.split(",");
                    if (parts.length != 20) {
                        parsedMatrix = null;
                    } else {
                        float[] vals = new float[20];
                        boolean ok = true;
                        for (int i = 0; i < 20; i++) {
                            try {
                                float v = Float.parseFloat(parts[i].trim());
                                if (Float.isNaN(v) || Float.isInfinite(v)) {
                                    ok = false;
                                    break;
                                }
                                vals[i] = v;
                            } catch (Exception e) {
                                ok = false;
                                break;
                            }
                        }
                        parsedMatrix = ok ? vals : null;
                    }
                }
                runOnUiThread(new Runnable() {
                    @Override
                    public void run() {
                        if (parsedMatrix == null) {
                            tv.setLayerPaint(null);
                        } else {
                            Paint p = new Paint();
                            p.setColorFilter(new ColorMatrixColorFilter(new ColorMatrix(parsedMatrix)));
                            tv.setLayerPaint(p);
                        }
                        tv.invalidate();
                    }
                });
            }

            @JavascriptInterface
            public void setNativeMirrorFront(final boolean enabled) {
                mirrorFrontCamera = enabled;
                final TextureView tv = nativePreviewView;
                if (tv == null) return;
                runOnUiThread(new Runnable() {
                    @Override
                    public void run() {
                        if (tv.getWidth() > 0 && tv.getHeight() > 0) {
                            configurePreviewTransform(
                                tv.getWidth(),
                                tv.getHeight(),
                                curPreviewSize.getWidth(),
                                curPreviewSize.getHeight(),
                                "user".equals(curFacing) && !mirrorFrontCamera
                            );
                            tv.invalidate();
                        }
                    }
                });
            }

            @JavascriptInterface
            public void setNativeAspectRatio(final String ratio) {
                if (ratio == null || ratio.isEmpty()) return;
                curAspectRatio = ratio;
                final TextureView tv = nativePreviewView;
                if (tv == null) return;
                runOnUiThread(new Runnable() {
                    @Override
                    public void run() {
                        if (tv.getWidth() > 0 && tv.getHeight() > 0) {
                            configurePreviewTransform(
                                tv.getWidth(),
                                tv.getHeight(),
                                curPreviewSize.getWidth(),
                                curPreviewSize.getHeight(),
                                "user".equals(curFacing) && !mirrorFrontCamera
                            );
                            tv.invalidate();
                        }
                    }
                });
            }

            @JavascriptInterface
            public void setNativePreviewRect(final float normL, final float normT, final float normW, final float normH) {
                if (normW <= 0.05f || normH <= 0.05f || Float.isNaN(normL) || Float.isNaN(normT)) {
                    previewRectNorm = null;
                } else {
                    previewRectNorm = new float[] { normL, normT, normW, normH };
                }
                final TextureView tv = nativePreviewView;
                if (tv == null) return;
                runOnUiThread(new Runnable() {
                    @Override
                    public void run() {
                        if (tv.getWidth() > 0 && tv.getHeight() > 0) {
                            configurePreviewTransform(
                                tv.getWidth(),
                                tv.getHeight(),
                                curPreviewSize.getWidth(),
                                curPreviewSize.getHeight(),
                                "user".equals(curFacing) && !mirrorFrontCamera
                            );
                        }
                    }
                });
            }

            @JavascriptInterface
            public void setNativeMaxResMode(final boolean enabled) {
                boolean shouldReopen = false;
                synchronized (camLock) {
                    if (curWantMaxRes != enabled) {
                        curWantMaxRes = enabled;
                        curSkipMaxRes = false;
                        shouldReopen = nativeCameraWanted && nativePreviewView != null && nativePreviewView.isAvailable();
                    }
                }
                if (shouldReopen) {
                    synchronized (camLock) {
                        scheduleOpenLocked(false);
                    }
                }
            }

            @JavascriptInterface
            public void applyCameraControls(final String controlsJson) {
                if (controlsJson == null || controlsJson.isEmpty()) return;
                boolean needReopenForMaxRes = false;
                try {
                    JSONObject parsed = new JSONObject(controlsJson);
                    final JSONObject sJson = parsed.optJSONObject("settings");
                    final JSONObject cJson = parsed.optJSONObject("comp");
                    if (parsed.has("mirrorSelfie")) {
                        final boolean m = parsed.optBoolean("mirrorSelfie", mirrorFrontCamera);
                        if (m != mirrorFrontCamera) {
                            mirrorFrontCamera = m;
                            setNativeMirrorFront(m);
                        }
                    }
                    if (parsed.has("portraitMode")) {
                        portraitMode = parsed.optBoolean("portraitMode", portraitMode);
                    }
                    if (parsed.has("aspectRatio")) {
                        String ar = parsed.optString("aspectRatio", curAspectRatio);
                        if (ar != null && !ar.equals(curAspectRatio)) {
                            setNativeAspectRatio(ar);
                        }
                    }
                    synchronized (camLock) {
                        if (parsed.has("maxRes")) {
                            boolean mr = parsed.optBoolean("maxRes", curWantMaxRes);
                            if (mr != curWantMaxRes) {
                                curWantMaxRes = mr;
                                curSkipMaxRes = false;
                                needReopenForMaxRes = nativeCameraWanted && nativePreviewView != null && nativePreviewView.isAvailable();
                            }
                        }
                        if (sJson != null) curSettingsJson = sJson;
                        if (cJson != null) curCompJson = cJson;
                    }
                    updateGyroRegistration(cJson != null && cJson.optBoolean("stabilize", false));
                } catch (Exception ignored) {
                    return;
                }
                if (needReopenForMaxRes) {
                    synchronized (camLock) {
                        scheduleOpenLocked(false);
                    }
                    return;
                }
                if (camHandler == null) return;
                camHandler.post(new Runnable() {
                    @Override
                    public void run() {
                        synchronized (camLock) {
                            if (activeSession == null || activePreviewBuilder == null) return;
                            try {
                                applyControlsToBuilder(
                                    activePreviewBuilder,
                                    curOpenChars,
                                    curTargetChars,
                                    curFacing,
                                    curSettingsJson,
                                    curCompJson,
                                    false,
                                    "off",
                                    null,
                                    null
                                );
                                if ("zoom".equals(curMode) || curZoomRatio > 1.02f || curZoomRatio < 0.98f) {
                                    applyZoomOnBuilder(activePreviewBuilder, curOpenChars, curZoomRatio);
                                }
                                activeSession.setRepeatingRequest(activePreviewBuilder.build(), previewCaptureCallback, camHandler);
                            } catch (Exception ignored) {}
                        }
                    }
                });
            }

            @JavascriptInterface
            public boolean setNativeTorch(boolean enabled) {
                synchronized (camLock) {
                    nativeTorchEnabled = enabled;
                    if (activeSession == null || activePreviewBuilder == null) return false;
                    try {
                        activePreviewBuilder.set(
                            CaptureRequest.FLASH_MODE,
                            enabled ? CaptureRequest.FLASH_MODE_TORCH : CaptureRequest.FLASH_MODE_OFF
                        );
                        activeSession.setRepeatingRequest(activePreviewBuilder.build(), previewCaptureCallback, camHandler);
                        return true;
                    } catch (Exception e) {
                        return false;
                    }
                }
            }

            @JavascriptInterface
            public float setNativeZoom(final float zoomRatio) {
                final float safeReq = (Float.isNaN(zoomRatio) || Float.isInfinite(zoomRatio) || zoomRatio <= 0.01f) ? 1.0f : zoomRatio;
                final float clamped;
                synchronized (camLock) {
                    float minZ = 1.0f;
                    float maxZ = 8.0f;
                    CameraCharacteristics cc = curOpenChars;
                    if (cc != null) {
                        if (Build.VERSION.SDK_INT >= 30) {
                            Range<Float> range = cc.get(CameraCharacteristics.CONTROL_ZOOM_RATIO_RANGE);
                            if (range != null) {
                                minZ = range.getLower();
                                maxZ = Math.min(10.0f, Math.max(minZ, range.getUpper()));
                            }
                        } else {
                            Float maxDig = cc.get(CameraCharacteristics.SCALER_AVAILABLE_MAX_DIGITAL_ZOOM);
                            if (maxDig != null && maxDig > 1.0f) {
                                maxZ = Math.min(10.0f, maxDig);
                            }
                        }
                    }
                    clamped = Math.max(minZ, Math.min(maxZ, safeReq));
                    curZoomRatio = clamped;
                    if (camHandler != null && activeSession != null && activePreviewBuilder != null && cc != null) {
                        camHandler.post(new Runnable() {
                            @Override
                            public void run() {
                                synchronized (camLock) {
                                    if (activeSession == null || activePreviewBuilder == null || curOpenChars == null) return;
                                    try {
                                        applyZoomOnBuilder(activePreviewBuilder, curOpenChars, curZoomRatio);
                                        activeSession.setRepeatingRequest(activePreviewBuilder.build(), previewCaptureCallback, camHandler);
                                    } catch (Exception ignored) {}
                                }
                            }
                        });
                    }
                }
                return clamped;
            }

            @JavascriptInterface
            public boolean setTorch(String cameraId, boolean enabled) {
                if (setNativeTorch(enabled)) return true;
                try {
                    CameraManager mgr = (CameraManager) context.getSystemService(Context.CAMERA_SERVICE);
                    if (mgr == null) return false;
                    String targetId = (cameraId != null && !cameraId.isEmpty()) ? cameraId : "0";
                    mgr.setTorchMode(targetId, enabled);
                    return true;
                } catch (Exception e) {
                    return false;
                }
            }

            @JavascriptInterface
            public boolean isSceneDark() {
                return nativeSceneDark || lastAeState == CaptureResult.CONTROL_AE_STATE_FLASH_REQUIRED;
            }

            @JavascriptInterface
            public String getLastMeteredExposure() {
                JSONObject o = new JSONObject();
                try {
                    o.put("iso", lastAutoIso > 0 ? lastAutoIso : 100);
                    o.put("exposureTimeNs", lastAutoExpNs > 0L ? lastAutoExpNs : 16_666_667L);
                } catch (Exception ignored) {}
                return o.toString();
            }

            @JavascriptInterface
            public void setNativeHardwareShutterEnabled(final boolean enabled) {
                hardwareShutterEnabled = enabled;
            }

            @JavascriptInterface
            public String getInstalledGalleryApps() {
                JSONArray arr = new JSONArray();
                try {
                    PackageManager pm = getPackageManager();
                    Intent intent = new Intent(Intent.ACTION_VIEW);
                    intent.setType("image/*");
                    List<ResolveInfo> resolved = pm.queryIntentActivities(intent, 0);
                    Set<String> seen = new HashSet<>();
                    List<JSONObject> items = new ArrayList<>();
                    String selfPkg = getPackageName();
                    for (ResolveInfo ri : resolved) {
                        if (ri == null || ri.activityInfo == null) continue;
                        String pkg = ri.activityInfo.packageName;
                        if (pkg == null || pkg.isEmpty() || pkg.equals(selfPkg) || seen.contains(pkg)) continue;
                        seen.add(pkg);
                        CharSequence labelCs = ri.loadLabel(pm);
                        String label = labelCs != null ? labelCs.toString().trim() : pkg;
                        JSONObject o = new JSONObject();
                        o.put("packageName", pkg);
                        o.put("label", label.isEmpty() ? pkg : label);
                        items.add(o);
                    }
                    Collections.sort(items, new Comparator<JSONObject>() {
                        @Override
                        public int compare(JSONObject a, JSONObject b) {
                            return a.optString("label", "").compareToIgnoreCase(b.optString("label", ""));
                        }
                    });
                    for (JSONObject o : items) arr.put(o);
                } catch (Exception ignored) {}
                return arr.toString();
            }

            @JavascriptInterface
            public boolean openPreferredGallery(final String preferredPkg) {
                try {
                    Intent intent = new Intent(Intent.ACTION_VIEW);
                    Uri uri = lastSavedPhotoUri;
                    if (uri != null) {
                        intent.setDataAndType(uri, "image/*");
                        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                    } else {
                        intent.setDataAndType(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, "image/*");
                    }
                    intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    if (preferredPkg != null && !preferredPkg.trim().isEmpty()) {
                        intent.setPackage(preferredPkg.trim());
                        if (intent.resolveActivity(getPackageManager()) != null) {
                            startActivity(intent);
                            return true;
                        }
                        intent.setPackage(null);
                    }
                    Intent chooser = Intent.createChooser(intent, "Open gallery");
                    chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    startActivity(chooser);
                    return true;
                } catch (Exception ignored) {
                    return false;
                }
            }

            @JavascriptInterface
            public void setNativeAeLock(final boolean locked) {
                aeLocked = locked;
                if (camHandler == null) return;
                camHandler.post(new Runnable() {
                    @Override
                    public void run() {
                        synchronized (camLock) {
                            if (activeSession == null || activePreviewBuilder == null) return;
                            try {
                                activePreviewBuilder.set(CaptureRequest.CONTROL_AE_LOCK, locked);
                                activeSession.setRepeatingRequest(activePreviewBuilder.build(), previewCaptureCallback, camHandler);
                            } catch (Exception ignored) {}
                        }
                    }
                });
            }

            @JavascriptInterface
            public void resetNativeFocus() {
                aeLocked = false;
                if (camHandler == null) return;
                camHandler.post(new Runnable() {
                    @Override
                    public void run() {
                        synchronized (camLock) {
                            if (activeSession == null || activePreviewBuilder == null) return;
                            try {
                                activePreviewBuilder.set(CaptureRequest.CONTROL_AE_LOCK, false);
                                activePreviewBuilder.set(CaptureRequest.CONTROL_AF_REGIONS, null);
                                activePreviewBuilder.set(CaptureRequest.CONTROL_AE_REGIONS, null);
                                activePreviewBuilder.set(CaptureRequest.CONTROL_AF_MODE, CaptureRequest.CONTROL_AF_MODE_CONTINUOUS_PICTURE);
                                activePreviewBuilder.set(CaptureRequest.CONTROL_AF_TRIGGER, CaptureRequest.CONTROL_AF_TRIGGER_CANCEL);
                                activeSession.capture(activePreviewBuilder.build(), null, camHandler);
                                activePreviewBuilder.set(CaptureRequest.CONTROL_AF_TRIGGER, CaptureRequest.CONTROL_AF_TRIGGER_IDLE);
                                activeSession.setRepeatingRequest(activePreviewBuilder.build(), previewCaptureCallback, camHandler);
                            } catch (Exception ignored) {}
                        }
                    }
                });
            }

            @JavascriptInterface
            public void focusNativeAt(final float normX, final float normY) {
                if (camHandler == null) return;
                camHandler.post(new Runnable() {
                    @Override
                    public void run() {
                        synchronized (camLock) {
                            if (activeSession == null || activePreviewBuilder == null || curTargetChars == null) return;
                            Rect active = curTargetChars.get(CameraCharacteristics.SENSOR_INFO_ACTIVE_ARRAY_SIZE);
                            if (active == null) return;
                            float sx = Math.max(0f, Math.min(1f, normX));
                            float sy = Math.max(0f, Math.min(1f, normY));
                            if ("user".equals(curFacing) && mirrorFrontCamera) {
                                sx = 1f - sx;
                            }
                            // Map view coords onto sensor active array accounting for sensor orientation
                            Integer sOriObj = curTargetChars.get(CameraCharacteristics.SENSOR_ORIENTATION);
                            int sOri = sOriObj != null ? sOriObj : 90;
                            float mx = sx;
                            float my = sy;
                            if (sOri == 90) {
                                mx = sy;
                                my = 1f - sx;
                            } else if (sOri == 270) {
                                mx = 1f - sy;
                                my = sx;
                            } else if (sOri == 180) {
                                mx = 1f - sx;
                                my = 1f - sy;
                            }
                            int halfW = Math.max(40, active.width() / 12);
                            int halfH = Math.max(40, active.height() / 12);
                            int cx = active.left + Math.round(mx * active.width());
                            int cy = active.top + Math.round(my * active.height());
                            Rect focusRect = new Rect(
                                Math.max(active.left, cx - halfW),
                                Math.max(active.top, cy - halfH),
                                Math.min(active.right, cx + halfW),
                                Math.min(active.bottom, cy + halfH)
                            );
                            MeteringRectangle mr = new MeteringRectangle(focusRect, MeteringRectangle.METERING_WEIGHT_MAX);
                            try {
                                activePreviewBuilder.set(CaptureRequest.CONTROL_AF_REGIONS, new MeteringRectangle[]{ mr });
                                activePreviewBuilder.set(CaptureRequest.CONTROL_AE_REGIONS, new MeteringRectangle[]{ mr });
                                activePreviewBuilder.set(CaptureRequest.CONTROL_AE_LOCK, aeLocked);
                                activePreviewBuilder.set(CaptureRequest.CONTROL_AF_MODE, CaptureRequest.CONTROL_AF_MODE_AUTO);
                                activePreviewBuilder.set(CaptureRequest.CONTROL_AF_TRIGGER, CaptureRequest.CONTROL_AF_TRIGGER_START);
                                activeSession.capture(activePreviewBuilder.build(), null, camHandler);
                                activePreviewBuilder.set(CaptureRequest.CONTROL_AF_TRIGGER, CaptureRequest.CONTROL_AF_TRIGGER_IDLE);
                                activeSession.setRepeatingRequest(activePreviewBuilder.build(), previewCaptureCallback, camHandler);
                            } catch (Exception ignored) {}
                        }
                    }
                });
            }

            @JavascriptInterface
            public void captureNativeStill(final String flashMode, final String requestId) {
                captureNativeStillPro(flashMode, "jpg", "", requestId);
            }

            @JavascriptInterface
            public void captureNativeStillPro(
                final String flashMode,
                final String format,
                final String controlsJson,
                final String requestId
            ) {
                if (camHandler == null) {
                    notifyNativePhotoReady(requestId, false, "Camera thread unavailable");
                    return;
                }
                JSONObject parsedSettings = curSettingsJson;
                JSONObject parsedComp = curCompJson;
                if (controlsJson != null && !controlsJson.isEmpty()) {
                    try {
                        JSONObject root = new JSONObject(controlsJson);
                        if (root.optJSONObject("settings") != null) parsedSettings = root.optJSONObject("settings");
                        if (root.optJSONObject("comp") != null) parsedComp = root.optJSONObject("comp");
                        if (root.has("mirrorSelfie")) {
                            mirrorFrontCamera = root.optBoolean("mirrorSelfie", mirrorFrontCamera);
                        }
                        if (root.has("aspectRatio")) {
                            String ar = root.optString("aspectRatio", curAspectRatio);
                            if (ar != null && !ar.isEmpty()) curAspectRatio = ar;
                        }
                        if (root.has("maxRes")) {
                            curWantMaxRes = root.optBoolean("maxRes", curWantMaxRes);
                        }
                        if (root.has("portraitMode")) {
                            portraitMode = root.optBoolean("portraitMode", portraitMode);
                        }
                    } catch (Exception ignored) {}
                }
                final boolean wantPortraitNow = portraitMode;
                boolean reqRawInRam = false;
                if (controlsJson != null && !controlsJson.isEmpty()) {
                    try {
                        reqRawInRam = new JSONObject(controlsJson).optBoolean("rawInRam", false);
                    } catch (Exception ignored) {}
                }
                final boolean wantRawInRam = reqRawInRam;
                final JSONObject sJson = parsedSettings != null ? parsedSettings : new JSONObject();
                final JSONObject cJson = parsedComp != null ? parsedComp : new JSONObject();
                final String reqFormat = (format == null || format.isEmpty()) ? "jpg" : format;
                final boolean wantStabilize = cJson.optBoolean("stabilize", false);
                final boolean wantHdr = cJson.optBoolean("hdr", false);
                final boolean wantDenoise = cJson.optBoolean("denoise", false);
                final boolean wantAntiBlur = cJson.optBoolean("antiBlur", false);
                final boolean wantDetail = cJson.optBoolean("detail", false);

                synchronized (camLock) {
                    curSettingsJson = sJson;
                    curCompJson = cJson;
                }
                updateGyroRegistration(wantStabilize);

                procExec.execute(new Runnable() {
                    @Override
                    public void run() {
                        if (wantStabilize && lastGyroMag > 0.08f) {
                            notifyCaptureStatus(requestId, "Waiting for steady hand…");
                            long start = System.currentTimeMillis();
                            while (lastGyroMag > 0.08f && (System.currentTimeMillis() - start) < 360L) {
                                try { Thread.sleep(40L); } catch (InterruptedException ignored) { break; }
                            }
                        }

                        // Resolve rear auto flash reliably via real AE precapture + scene-dark fallback
                        boolean manualModeNow = "manual".equals(sJson.optString("mode", "auto"))
                            && (!sJson.isNull("iso") || !sJson.isNull("exposureTimeNs"));
                        boolean needAutoPrecapture = false;
                        synchronized (camLock) {
                            needAutoPrecapture = "auto".equals(flashMode)
                                && "environment".equals(curFacing)
                                && !manualModeNow
                                && !nativeTorchEnabled
                                && activeSession != null
                                && activePreviewBuilder != null;
                        }
                        String tempResolvedFlash = flashMode;
                        if (needAutoPrecapture) {
                            final Object preLock = new Object();
                            final boolean[] preDone = new boolean[]{ false };
                            synchronized (camLock) {
                                if (activeSession != null && activePreviewBuilder != null) {
                                    try {
                                        activePreviewBuilder.set(CaptureRequest.CONTROL_AE_MODE, CaptureRequest.CONTROL_AE_MODE_ON_AUTO_FLASH);
                                        activePreviewBuilder.set(CaptureRequest.CONTROL_AE_PRECAPTURE_TRIGGER, CaptureRequest.CONTROL_AE_PRECAPTURE_TRIGGER_START);
                                        activeSession.capture(activePreviewBuilder.build(), new CameraCaptureSession.CaptureCallback() {
                                            @Override
                                            public void onCaptureCompleted(@NonNull CameraCaptureSession s, @NonNull CaptureRequest r, @NonNull TotalCaptureResult res) {
                                                Integer st = res.get(CaptureResult.CONTROL_AE_STATE);
                                                if (st != null) {
                                                    lastAeState = st;
                                                    if (st == CaptureResult.CONTROL_AE_STATE_FLASH_REQUIRED) {
                                                        nativeSceneDark = true;
                                                    }
                                                }
                                                synchronized (preLock) {
                                                    preDone[0] = true;
                                                    preLock.notifyAll();
                                                }
                                            }
                                            @Override
                                            public void onCaptureFailed(@NonNull CameraCaptureSession s, @NonNull CaptureRequest r, @NonNull CaptureFailure f) {
                                                synchronized (preLock) {
                                                    preDone[0] = true;
                                                    preLock.notifyAll();
                                                }
                                            }
                                        }, camHandler);
                                        activePreviewBuilder.set(CaptureRequest.CONTROL_AE_PRECAPTURE_TRIGGER, CaptureRequest.CONTROL_AE_PRECAPTURE_TRIGGER_IDLE);
                                    } catch (Exception ignored) {
                                        synchronized (preLock) {
                                            preDone[0] = true;
                                            preLock.notifyAll();
                                        }
                                    }
                                } else {
                                    preDone[0] = true;
                                }
                            }
                            long preStart = System.currentTimeMillis();
                            while ((System.currentTimeMillis() - preStart) < 380L) {
                                int st = lastAeState;
                                if (st == CaptureResult.CONTROL_AE_STATE_FLASH_REQUIRED
                                    || (preDone[0] && (st == CaptureResult.CONTROL_AE_STATE_CONVERGED
                                        || st == CaptureResult.CONTROL_AE_STATE_LOCKED))) {
                                    break;
                                }
                                try { Thread.sleep(25L); } catch (InterruptedException ignored) { break; }
                            }
                            boolean fireFlash = (lastAeState == CaptureResult.CONTROL_AE_STATE_FLASH_REQUIRED) || nativeSceneDark;
                            tempResolvedFlash = fireFlash ? "on" : "off";
                            synchronized (camLock) {
                                if (activeSession != null && activePreviewBuilder != null) {
                                    try {
                                        activePreviewBuilder.set(CaptureRequest.CONTROL_AE_PRECAPTURE_TRIGGER, CaptureRequest.CONTROL_AE_PRECAPTURE_TRIGGER_IDLE);
                                        activePreviewBuilder.set(CaptureRequest.CONTROL_AE_MODE, CaptureRequest.CONTROL_AE_MODE_ON);
                                    } catch (Exception ignored) {}
                                }
                            }
                        }
                        final String resolvedFlash = tempResolvedFlash;

                        camHandler.post(new Runnable() {
                            @Override
                            public void run() {
                                synchronized (camLock) {
                                    if (activeDevice == null || activeSession == null || activeImageReader == null) {
                                        notifyNativePhotoReady(requestId, false, "Native camera not ready");
                                        return;
                                    }
                                    CaptureJob enqueuedJob = null;
                                    try {
                                        final boolean isSelfieNow = "user".equals(curFacing) && mirrorFrontCamera;
                                        final int mmNow = curEquiv35mm;
                                        boolean doRaw = ("raw".equals(reqFormat) || "raw+jpg".equals(reqFormat));
                                        if (doRaw) {
                                            if (!curSessionHasRaw || activeRawReader == null) {
                                                notifyNativePhotoReady(requestId, false, "RAW sensor stream not active on this lens");
                                                return;
                                            }
                                            final CameraCharacteristics rawCcNow = curTargetChars != null ? curTargetChars : curOpenChars;
                                            final int rawOriNow = computeJpegOrientation(curTargetChars);
                                            final CaptureJob rawJob = new CaptureJob(
                                                requestId, "raw", 1, wantDetail, wantPortraitNow, isSelfieNow, mmNow, reqFormat, rawOriNow, rawCcNow
                                            );
                                            pendingJobs.addLast(rawJob);
                                            enqueuedJob = rawJob;

                                            CaptureRequest.Builder rawReq = activeDevice.createCaptureRequest(CameraDevice.TEMPLATE_STILL_CAPTURE);
                                            rawReq.addTarget(activeRawReader.getSurface());
                                            if ("raw+jpg".equals(reqFormat)) {
                                                rawReq.addTarget(activeImageReader.getSurface());
                                                rawReq.set(CaptureRequest.JPEG_ORIENTATION, rawOriNow);
                                                rawReq.set(CaptureRequest.JPEG_QUALITY, (byte) 99);
                                            }
                                            applyControlsToBuilder(rawReq, curOpenChars, curTargetChars, curFacing, sJson, cJson, true, resolvedFlash, null, null);
                                            boolean useMaxResRaw = Build.VERSION.SDK_INT >= 31
                                                && curWantMaxRes
                                                && curSessionRawIsMaxRes
                                                && ("raw".equals(reqFormat) || curSessionMaxRes);
                                            if (useMaxResRaw && Build.VERSION.SDK_INT >= 31) {
                                                rawReq.set(CaptureRequest.SENSOR_PIXEL_MODE, CameraMetadata.SENSOR_PIXEL_MODE_MAXIMUM_RESOLUTION);
                                            }
                                            if (!useMaxResRaw && ("zoom".equals(curMode) || curZoomRatio > 1.02f || curZoomRatio < 0.98f)) {
                                                applyZoomOnBuilder(rawReq, curOpenChars, curZoomRatio);
                                            }
                                            activeSession.capture(rawReq.build(), new CameraCaptureSession.CaptureCallback() {
                                                @Override
                                                public void onCaptureCompleted(
                                                    @NonNull CameraCaptureSession s,
                                                    @NonNull CaptureRequest req,
                                                    @NonNull TotalCaptureResult res
                                                ) {
                                                    synchronized (camLock) {
                                                        rawJob.rawResult = res;
                                                    }
                                                    tryFinalizeRawCapture(rawJob);
                                                }
                                            }, camHandler);
                                            return;
                                        }

                                        // Wait briefly for active autofocus scan to settle so photos are razor sharp
                                        if (sJson.isNull("focusDistance")) {
                                            int af = lastAfState;
                                            if (af == CaptureResult.CONTROL_AF_STATE_ACTIVE_SCAN || af == CaptureResult.CONTROL_AF_STATE_PASSIVE_SCAN) {
                                                long afStart = System.currentTimeMillis();
                                                while ((System.currentTimeMillis() - afStart) < 220L) {
                                                    int curAf = lastAfState;
                                                    if (curAf != CaptureResult.CONTROL_AF_STATE_ACTIVE_SCAN && curAf != CaptureResult.CONTROL_AF_STATE_PASSIVE_SCAN) {
                                                        break;
                                                    }
                                                    try { Thread.sleep(20L); } catch (InterruptedException ignored) { break; }
                                                }
                                            }
                                        }

                                        final boolean useMaxResStill = Build.VERSION.SDK_INT >= 31 && curWantMaxRes && curSessionMaxRes;
                                        if (useMaxResStill) {
                                            CaptureJob hiJob = new CaptureJob(
                                                requestId, null, 1, wantDetail, wantPortraitNow, isSelfieNow, mmNow, "jpg", 0, null
                                            );
                                            pendingJobs.addLast(hiJob);
                                            enqueuedJob = hiJob;
                                            CaptureRequest.Builder hiStill = activeDevice.createCaptureRequest(CameraDevice.TEMPLATE_STILL_CAPTURE);
                                            hiStill.addTarget(activeImageReader.getSurface());
                                            hiStill.set(CaptureRequest.JPEG_ORIENTATION, computeJpegOrientation(curTargetChars));
                                            hiStill.set(CaptureRequest.JPEG_QUALITY, (byte) 99);
                                            applyControlsToBuilder(hiStill, curOpenChars, curTargetChars, curFacing, sJson, cJson, true, resolvedFlash, null, null);
                                            if (Build.VERSION.SDK_INT >= 31) {
                                                hiStill.set(CaptureRequest.SENSOR_PIXEL_MODE, CameraMetadata.SENSOR_PIXEL_MODE_MAXIMUM_RESOLUTION);
                                            }
                                            if (Build.VERSION.SDK_INT >= 30 && ("zoom".equals(curMode) || curZoomRatio > 1.02f || curZoomRatio < 0.98f)) {
                                                Range<Float> zr = curOpenChars != null ? curOpenChars.get(CameraCharacteristics.CONTROL_ZOOM_RATIO_RANGE) : null;
                                                if (zr != null) {
                                                    float clampedZ = Math.max(zr.getLower(), Math.min(zr.getUpper(), curZoomRatio));
                                                    hiStill.set(CaptureRequest.CONTROL_ZOOM_RATIO, clampedZ);
                                                }
                                            }
                                            activeSession.capture(hiStill.build(), null, camHandler);
                                            return;
                                        }

                                        final int legacyBurst = Math.max(2, Math.min(7, cJson.optInt("burstCount", 3)));
                                        final int hdrCount = Math.max(2, Math.min(7, cJson.optInt("hdrCount", legacyBurst)));
                                        final int denoiseCount = Math.max(2, Math.min(7, cJson.optInt("denoiseCount", legacyBurst)));
                                        final int antiBlurCount = Math.max(2, Math.min(7, cJson.optInt("antiBlurCount", legacyBurst)));

                                        // Build unified de-duplicated optimal capture plan:
                                        // Share 0 EV base frames across Anti-Blur & Denoise, and exclude duplicate 0 EV stop from HDR brackets.
                                        final boolean hasBaseBurst = wantAntiBlur || wantDenoise;
                                        final int plannedBase = hasBaseBurst
                                            ? Math.max(wantAntiBlur ? antiBlurCount : 0, wantDenoise ? denoiseCount : 0)
                                            : (wantHdr && (hdrCount % 2 == 1) ? 1 : 0);
                                        final List<Float> plannedHdrStops = new ArrayList<>();
                                        if (wantHdr) {
                                            for (int i = 0; i < hdrCount; i++) {
                                                float stop = (hdrCount <= 1) ? 0f : (-1.6f + (3.2f * i) / (hdrCount - 1));
                                                if (plannedBase > 0 && Math.abs(stop) < 0.08f) continue;
                                                plannedHdrStops.add(stop);
                                            }
                                        }
                                        final int plannedTotal = (hasBaseBurst || wantHdr) ? (plannedBase + plannedHdrStops.size()) : 1;

                                        // In-RAM RAW_SENSOR -> JPEG & fast RAM linear combined pipeline (skips OEM JPEG compression/sharpening)
                                        if (wantRawInRam && "jpg".equals(reqFormat) && curSessionHasRaw && activeRawReader != null && curRawSize != null) {
                                            final CameraCharacteristics rawCcNow = curTargetChars != null ? curTargetChars : curOpenChars;
                                            if (isRawInRamSupported(rawCcNow) && hasRamBudgetForRaw(curRawSize, plannedTotal)) {
                                                final String rMode = (hasBaseBurst || wantHdr) ? "raw_combo" : "raw_jpg";
                                                final int rawOriNow = computeJpegOrientation(curTargetChars);
                                                final CaptureJob rJob = new CaptureJob(
                                                    requestId, rMode, plannedTotal, wantDetail, wantPortraitNow, isSelfieNow, mmNow, "jpg", rawOriNow, rawCcNow,
                                                    wantAntiBlur, wantDenoise, wantHdr, plannedBase, plannedHdrStops.size()
                                                );
                                                pendingJobs.addLast(rJob);
                                                enqueuedJob = rJob;

                                                CameraCaptureSession.CaptureCallback rawCb = new CameraCaptureSession.CaptureCallback() {
                                                    @Override
                                                    public void onCaptureCompleted(
                                                        @NonNull CameraCaptureSession s,
                                                        @NonNull CaptureRequest req,
                                                        @NonNull TotalCaptureResult res
                                                    ) {
                                                        synchronized (camLock) {
                                                            rJob.rawResults.add(res);
                                                        }
                                                        tryFinalizeRawToJpeg(rJob);
                                                    }
                                                };

                                                if (plannedTotal == 1) {
                                                    notifyCaptureStatus(requestId, "Shooting RAW in RAM…");
                                                    CaptureRequest.Builder rawReq = activeDevice.createCaptureRequest(CameraDevice.TEMPLATE_STILL_CAPTURE);
                                                    rawReq.addTarget(activeRawReader.getSurface());
                                                    applyControlsToBuilder(rawReq, curOpenChars, curTargetChars, curFacing, sJson, cJson, true, resolvedFlash, null, null);
                                                    if ("zoom".equals(curMode) || curZoomRatio > 1.02f || curZoomRatio < 0.98f) {
                                                        applyZoomOnBuilder(rawReq, curOpenChars, curZoomRatio);
                                                    }
                                                    activeSession.capture(rawReq.build(), rawCb, camHandler);
                                                } else {
                                                    notifyCaptureStatus(requestId, wantHdr ? "RAW combined bracket (" + plannedTotal + ")…" : "RAW burst (" + plannedTotal + ") in RAM…");
                                                    Rational evStepRat = rawCcNow != null ? rawCcNow.get(CameraCharacteristics.CONTROL_AE_COMPENSATION_STEP) : null;
                                                    float evStep = (evStepRat != null && evStepRat.floatValue() > 0f) ? evStepRat.floatValue() : (1f / 3f);
                                                    float baseEv = (float) sJson.optDouble("evComp", 0.0);
                                                    List<CaptureRequest> rawBurst = new ArrayList<>();
                                                    String baseFlash = wantHdr ? "off" : resolvedFlash;
                                                    for (int i = 0; i < plannedBase; i++) {
                                                        CaptureRequest.Builder rb = activeDevice.createCaptureRequest(CameraDevice.TEMPLATE_STILL_CAPTURE);
                                                        rb.addTarget(activeRawReader.getSurface());
                                                        applyControlsToBuilder(rb, curOpenChars, curTargetChars, curFacing, sJson, cJson, true, baseFlash, null, null);
                                                        if ("zoom".equals(curMode) || curZoomRatio > 1.02f || curZoomRatio < 0.98f) {
                                                            applyZoomOnBuilder(rb, curOpenChars, curZoomRatio);
                                                        }
                                                        rawBurst.add(rb.build());
                                                    }
                                                    for (float stop : plannedHdrStops) {
                                                        CaptureRequest.Builder rb = activeDevice.createCaptureRequest(CameraDevice.TEMPLATE_STILL_CAPTURE);
                                                        rb.addTarget(activeRawReader.getSurface());
                                                        float mult = (float) Math.pow(2.0, stop);
                                                        int evSteps = Math.round((baseEv + stop) / evStep);
                                                        applyControlsToBuilder(rb, curOpenChars, curTargetChars, curFacing, sJson, cJson, true, "off", evSteps, mult);
                                                        if ("zoom".equals(curMode) || curZoomRatio > 1.02f || curZoomRatio < 0.98f) {
                                                            applyZoomOnBuilder(rb, curOpenChars, curZoomRatio);
                                                        }
                                                        rawBurst.add(rb.build());
                                                    }
                                                    activeSession.captureBurst(rawBurst, rawCb, camHandler);
                                                }
                                                return;
                                            } else {
                                                notifyCaptureStatus(requestId, "Standard JPG (low RAM / no RAW)");
                                            }
                                        }

                                        if (hasBaseBurst || wantHdr) {
                                            CaptureJob comboJob = new CaptureJob(
                                                requestId, "combo", plannedTotal, wantDetail, wantPortraitNow, isSelfieNow, mmNow, "jpg", 0, null,
                                                wantAntiBlur, wantDenoise, wantHdr, plannedBase, plannedHdrStops.size()
                                            );
                                            pendingJobs.addLast(comboJob);
                                            enqueuedJob = comboJob;
                                            CameraCharacteristics cc = curTargetChars != null ? curTargetChars : curOpenChars;
                                            Rational evStepRat = cc != null ? cc.get(CameraCharacteristics.CONTROL_AE_COMPENSATION_STEP) : null;
                                            float evStep = (evStepRat != null && evStepRat.floatValue() > 0f) ? evStepRat.floatValue() : (1f / 3f);
                                            float baseEv = (float) sJson.optDouble("evComp", 0.0);
                                            int[] nrModes = cc != null ? cc.get(CameraCharacteristics.NOISE_REDUCTION_AVAILABLE_NOISE_REDUCTION_MODES) : null;
                                            int[] edgeModes = cc != null ? cc.get(CameraCharacteristics.EDGE_AVAILABLE_EDGE_MODES) : null;
                                            List<CaptureRequest> burst = new ArrayList<>();
                                            String baseFlash = wantHdr ? "off" : resolvedFlash;
                                            for (int i = 0; i < plannedBase; i++) {
                                                CaptureRequest.Builder b = activeDevice.createCaptureRequest(CameraDevice.TEMPLATE_STILL_CAPTURE);
                                                b.addTarget(activeImageReader.getSurface());
                                                b.set(CaptureRequest.JPEG_ORIENTATION, computeJpegOrientation(curTargetChars));
                                                b.set(CaptureRequest.JPEG_QUALITY, (byte) 100);
                                                applyControlsToBuilder(b, curOpenChars, curTargetChars, curFacing, sJson, cJson, true, baseFlash, null, null);
                                                if (wantDenoise || wantHdr) {
                                                    if (intArrayContains(nrModes, CameraMetadata.NOISE_REDUCTION_MODE_FAST)) {
                                                        b.set(CaptureRequest.NOISE_REDUCTION_MODE, CameraMetadata.NOISE_REDUCTION_MODE_FAST);
                                                    }
                                                    if (intArrayContains(edgeModes, CameraMetadata.EDGE_MODE_FAST)) {
                                                        b.set(CaptureRequest.EDGE_MODE, CameraMetadata.EDGE_MODE_FAST);
                                                    }
                                                }
                                                if ("zoom".equals(curMode) || curZoomRatio > 1.02f || curZoomRatio < 0.98f) {
                                                    applyZoomOnBuilder(b, curOpenChars, curZoomRatio);
                                                }
                                                burst.add(b.build());
                                            }
                                            for (float stop : plannedHdrStops) {
                                                float mult = (float) Math.pow(2.0, stop);
                                                CaptureRequest.Builder b = activeDevice.createCaptureRequest(CameraDevice.TEMPLATE_STILL_CAPTURE);
                                                b.addTarget(activeImageReader.getSurface());
                                                b.set(CaptureRequest.JPEG_ORIENTATION, computeJpegOrientation(curTargetChars));
                                                b.set(CaptureRequest.JPEG_QUALITY, (byte) 100);
                                                int evSteps = Math.round((baseEv + stop) / evStep);
                                                applyControlsToBuilder(b, curOpenChars, curTargetChars, curFacing, sJson, cJson, true, "off", evSteps, mult);
                                                if (intArrayContains(nrModes, CameraMetadata.NOISE_REDUCTION_MODE_FAST)) {
                                                    b.set(CaptureRequest.NOISE_REDUCTION_MODE, CameraMetadata.NOISE_REDUCTION_MODE_FAST);
                                                }
                                                if (intArrayContains(edgeModes, CameraMetadata.EDGE_MODE_FAST)) {
                                                    b.set(CaptureRequest.EDGE_MODE, CameraMetadata.EDGE_MODE_FAST);
                                                }
                                                if ("zoom".equals(curMode) || curZoomRatio > 1.02f || curZoomRatio < 0.98f) {
                                                    applyZoomOnBuilder(b, curOpenChars, curZoomRatio);
                                                }
                                                burst.add(b.build());
                                            }
                                            activeSession.captureBurst(burst, null, camHandler);
                                            return;
                                        }

                                        // Fast non-blocking single-shot path using full vendor HIGH_QUALITY ISP pipeline
                                        CaptureJob singleJob = new CaptureJob(
                                            requestId, null, 1, wantDetail, wantPortraitNow, isSelfieNow, mmNow, "jpg", 0, null
                                        );
                                        pendingJobs.addLast(singleJob);
                                        enqueuedJob = singleJob;
                                        CaptureRequest.Builder still = activeDevice.createCaptureRequest(CameraDevice.TEMPLATE_STILL_CAPTURE);
                                        still.addTarget(activeImageReader.getSurface());
                                        still.set(CaptureRequest.JPEG_ORIENTATION, computeJpegOrientation(curTargetChars));
                                        still.set(CaptureRequest.JPEG_QUALITY, (byte) 100);
                                        applyControlsToBuilder(still, curOpenChars, curTargetChars, curFacing, sJson, cJson, true, resolvedFlash, null, null);
                                        if ("zoom".equals(curMode) || curZoomRatio > 1.02f || curZoomRatio < 0.98f) {
                                            applyZoomOnBuilder(still, curOpenChars, curZoomRatio);
                                        }
                                        activeSession.capture(still.build(), null, camHandler);
                                    } catch (Exception e) {
                                        if (enqueuedJob != null) {
                                            pendingJobs.remove(enqueuedJob);
                                            if (enqueuedJob.rawImage != null) {
                                                try { enqueuedJob.rawImage.close(); } catch (Exception ignored) {}
                                            }
                                        }
                                        notifyNativePhotoReady(requestId, false, e.getMessage());
                                    }
                                }
                            }
                        });
                    }
                });
            }

            @JavascriptInterface
            public void setScreenFlashBrightness(boolean active) {
                setWindowBrightness(active);
            }

            @JavascriptInterface
            public void setBackgroundProcessing(int activeCount, String label) {
                activeJsProcJobs.set(Math.max(0, activeCount));
                updateProcessingNotification(label, -1);
            }

            @JavascriptInterface
            public void setBackgroundProcessingProgress(int activeCount, String label, int progressPct) {
                activeJsProcJobs.set(Math.max(0, activeCount));
                int pct = Math.max(-1, Math.min(100, progressPct));
                updateProcessingNotification(label, pct);
            }

            @JavascriptInterface
            public void sonyStartService(String configJson) {
                SonyImportService.saveConfigJson(context, configJson != null ? configJson : "{}");
                Intent intent = new Intent(context, SonyImportService.class);
                intent.setAction(SonyImportService.ACTION_START);
                intent.putExtra(SonyImportService.EXTRA_CONFIG, configJson != null ? configJson : "{}");
                try {
                    ContextCompat.startForegroundService(context, intent);
                } catch (Exception ignored) {
                    try { context.startService(intent); } catch (Exception ignored2) {}
                }
            }

            @JavascriptInterface
            public void sonyStopService() {
                Intent intent = new Intent(context, SonyImportService.class);
                intent.setAction(SonyImportService.ACTION_STOP);
                try { context.startService(intent); } catch (Exception ignored) {}
            }

            @JavascriptInterface
            public void sonyUpdateConfig(String configJson) {
                SonyImportService.saveConfigJson(context, configJson != null ? configJson : "{}");
                Intent intent = new Intent(context, SonyImportService.class);
                intent.setAction(SonyImportService.ACTION_UPDATE_CONFIG);
                intent.putExtra(SonyImportService.EXTRA_CONFIG, configJson != null ? configJson : "{}");
                try { context.startService(intent); } catch (Exception ignored) {}
            }

            @JavascriptInterface
            public String sonyGetStatus() {
                return SonyImportService.getStatusJson(context);
            }

            @JavascriptInterface
            public String sonyProbeConnection() {
                return SonyImportService.probeNow(context);
            }

            @JavascriptInterface
            public String sonyBrowseMedia(String source) {
                return SonyImportService.browseMedia(context, source != null ? source : "auto");
            }

            @JavascriptInterface
            public void sonyPickSdFolder() {
                runOnUiThread(new Runnable() {
                    @Override
                    public void run() {
                        try {
                            Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
                            intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
                            startActivityForResult(intent, REQUEST_SONY_SD_TREE);
                        } catch (Exception e) {
                            Toast.makeText(context, "Could not open folder picker", Toast.LENGTH_SHORT).show();
                        }
                    }
                });
            }

            @JavascriptInterface
            public void sonyImportItems(String source, String itemsJson) {
                Intent intent = new Intent(context, SonyImportService.class);
                intent.setAction(SonyImportService.ACTION_IMPORT_ITEMS);
                intent.putExtra(SonyImportService.EXTRA_SOURCE, source != null ? source : "auto");
                intent.putExtra(SonyImportService.EXTRA_ITEMS, itemsJson != null ? itemsJson : "[]");
                try {
                    ContextCompat.startForegroundService(context, intent);
                } catch (Exception ignored) {
                    try { context.startService(intent); } catch (Exception ignored2) {}
                }
            }

            @JavascriptInterface
            public void sonyStartLiveView() {
                SonyImportService.requestLiveView(context, true);
            }

            @JavascriptInterface
            public void sonyStopLiveView() {
                SonyImportService.requestLiveView(context, false);
            }

            @JavascriptInterface
            public void sonyTriggerShutter() {
                SonyImportService.triggerShutterAsync(context);
            }

            @JavascriptInterface
            public String sonyListSpool() {
                return SonyImportService.listSpoolJson(context);
            }

            @JavascriptInterface
            public int sonyGetSpoolSize(String id) {
                return SonyImportService.getSpoolFileSize(context, id);
            }

            @JavascriptInterface
            public String sonyReadSpoolChunk(String id, int offset, int length) {
                return SonyImportService.readSpoolChunkBase64(context, id, offset, length);
            }

            @JavascriptInterface
            public void sonyAckSpoolFile(String id) {
                SonyImportService.ackSpoolFile(context, id);
            }

            @JavascriptInterface
            public String getCaptureFilename(String requestId) {
                synchronized (capturedFiles) {
                    String n = captureFilenames.get(requestId);
                    return n != null ? n : "";
                }
            }

            @JavascriptInterface
            public String getCaptureMime(String requestId) {
                synchronized (capturedFiles) {
                    String m = captureMimes.get(requestId);
                    return m != null ? m : "";
                }
            }

            @JavascriptInterface
            public int getCaptureSize(String requestId) {
                synchronized (capturedFiles) {
                    byte[] ram = capturedRamBytes.get(requestId);
                    if (ram != null) return ram.length;
                    File f = capturedFiles.get(requestId);
                    return (f != null && f.exists()) ? (int) f.length() : 0;
                }
            }

            @JavascriptInterface
            public String readCaptureChunk(String requestId, int offset, int length) {
                byte[] ram;
                File f;
                synchronized (capturedFiles) {
                    ram = capturedRamBytes.get(requestId);
                    f = capturedFiles.get(requestId);
                }
                if (ram != null) {
                    if (offset < 0 || offset >= ram.length || length <= 0) return "";
                    int toCopy = Math.min(length, ram.length - offset);
                    return Base64.encodeToString(ram, offset, toCopy, Base64.NO_WRAP);
                }
                if (f == null || !f.exists() || length <= 0) return "";
                try {
                    FileInputStream fis = new FileInputStream(f);
                    try {
                        long skipped = 0;
                        while (skipped < offset) {
                            long n = fis.skip(offset - skipped);
                            if (n <= 0) break;
                            skipped += n;
                        }
                        byte[] buf = new byte[length];
                        int read = fis.read(buf);
                        if (read <= 0) return "";
                        return Base64.encodeToString(buf, 0, read, Base64.NO_WRAP);
                    } finally {
                        fis.close();
                    }
                } catch (Exception e) {
                    return "";
                }
            }

            @JavascriptInterface
            public void deleteCaptureFile(String requestId) {
                File f;
                synchronized (capturedFiles) {
                    byte[] ram = capturedRamBytes.remove(requestId);
                    if (ram != null) {
                        capturedRamBytesTotal = Math.max(0L, capturedRamBytesTotal - ram.length);
                    }
                    f = capturedFiles.remove(requestId);
                    captureFilenames.remove(requestId);
                    captureMimes.remove(requestId);
                }
                if (f != null && f.exists()) {
                    try { f.delete(); } catch (Exception ignored) {}
                }
            }

            private String sanitizeName(String raw) {
                String base = new File(raw == null ? "export.jpg" : raw).getName();
                base = base.replaceAll("[^a-zA-Z0-9._-]", "_");
                return base.isEmpty() ? "export.jpg" : base;
            }

            private File uniqueLegacyFile(File dir, String name) {
                File candidate = new File(dir, name);
                if (!candidate.exists()) return candidate;
                int dot = name.lastIndexOf('.');
                String stem = dot > 0 ? name.substring(0, dot) : name;
                String ext = dot > 0 ? name.substring(dot) : "";
                int i = 2;
                while (candidate.exists()) {
                    candidate = new File(dir, stem + "_" + i + ext);
                    i++;
                }
                return candidate;
            }

            @JavascriptInterface
            public synchronized String beginSave(String rawFilename, String rawMime) {
                JSONObject res = new JSONObject();
                try {
                    String safeName = sanitizeName(rawFilename);
                    String mime = (rawMime == null || rawMime.isEmpty()) ? "image/jpeg" : rawMime;
                    boolean isImage = mime.startsWith("image/");
                    SaveSession session = new SaveSession();
                    session.isImage = isImage;
                    session.filename = safeName;

                    if (Build.VERSION.SDK_INT >= 29) {
                        ContentResolver resolver = context.getContentResolver();
                        ContentValues values = new ContentValues();
                        if (isImage) {
                            session.folder = "DCIM/FilmSim";
                            values.put(MediaStore.Images.Media.DISPLAY_NAME, safeName);
                            values.put(MediaStore.Images.Media.MIME_TYPE, mime);
                            values.put(MediaStore.Images.Media.RELATIVE_PATH, Environment.DIRECTORY_DCIM + "/FilmSim");
                            values.put(MediaStore.Images.Media.IS_PENDING, 1);
                            session.uri = resolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values);
                        } else {
                            session.folder = "Download/FilmSim";
                            values.put(MediaStore.Downloads.DISPLAY_NAME, safeName);
                            values.put(MediaStore.Downloads.MIME_TYPE, mime);
                            values.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/FilmSim");
                            values.put(MediaStore.Downloads.IS_PENDING, 1);
                            session.uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
                        }
                        if (session.uri == null) {
                            throw new Exception("MediaStore returned null URI");
                        }
                        session.stream = resolver.openOutputStream(session.uri);
                        if (session.stream == null) {
                            throw new Exception("Could not open MediaStore stream");
                        }
                    } else {
                        File baseDir = isImage
                            ? Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DCIM)
                            : Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS);
                        session.folder = isImage ? "DCIM/FilmSim" : "Download/FilmSim";
                        File targetDir = new File(baseDir, "FilmSim");
                        if (!targetDir.exists() && !targetDir.mkdirs()) {
                            throw new Exception("Could not create folder " + session.folder);
                        }
                        File target = uniqueLegacyFile(targetDir, safeName);
                        session.legacyFile = target;
                        session.filename = target.getName();
                        session.stream = new FileOutputStream(target);
                    }

                    String id = UUID.randomUUID().toString();
                    sessions.put(id, session);
                    res.put("ok", true);
                    res.put("id", id);
                    res.put("folder", session.folder);
                    res.put("filename", session.filename);
                } catch (Exception e) {
                    try {
                        res.put("ok", false);
                        res.put("error", e.getMessage());
                    } catch (Exception ignored) {}
                }
                return res.toString();
            }

            @JavascriptInterface
            public synchronized boolean writeChunk(String id, String base64Chunk) {
                SaveSession session = sessions.get(id);
                if (session == null || session.stream == null) return false;
                try {
                    byte[] bytes = Base64.decode(base64Chunk, Base64.DEFAULT);
                    session.stream.write(bytes);
                    return true;
                } catch (Exception e) {
                    return false;
                }
            }

            @JavascriptInterface
            public synchronized String finishSave(String id) {
                JSONObject res = new JSONObject();
                SaveSession session = sessions.remove(id);
                if (session == null) {
                    try {
                        res.put("saved", false);
                        res.put("error", "Save session missing");
                    } catch (Exception ignored) {}
                    return res.toString();
                }
                try {
                    if (session.stream != null) {
                        session.stream.flush();
                        session.stream.close();
                        session.stream = null;
                    }
                    if (Build.VERSION.SDK_INT >= 29 && session.uri != null) {
                        ContentValues done = new ContentValues();
                        done.put(MediaStore.MediaColumns.IS_PENDING, 0);
                        context.getContentResolver().update(session.uri, done, null, null);
                        lastSavedPhotoUri = session.uri;
                    } else if (session.legacyFile != null) {
                        MediaScannerConnection.scanFile(
                            context,
                            new String[]{ session.legacyFile.getAbsolutePath() },
                            null,
                            new MediaScannerConnection.OnScanCompletedListener() {
                                @Override
                                public void onScanCompleted(String path, Uri uri) {
                                    if (uri != null) lastSavedPhotoUri = uri;
                                }
                            }
                        );
                    }
                    res.put("saved", true);
                    res.put("folder", session.folder);
                    res.put("filename", session.filename);
                } catch (Exception e) {
                    try {
                        res.put("saved", false);
                        res.put("error", e.getMessage());
                    } catch (Exception ignored) {}
                }
                return res.toString();
            }

            @JavascriptInterface
            public synchronized void abortSave(String id) {
                SaveSession session = sessions.remove(id);
                if (session == null) return;
                try {
                    if (session.stream != null) {
                        session.stream.close();
                    }
                } catch (Exception ignored) {}
                if (Build.VERSION.SDK_INT >= 29 && session.uri != null) {
                    try {
                        context.getContentResolver().delete(session.uri, null, null);
                    } catch (Exception ignored) {}
                } else if (session.legacyFile != null && session.legacyFile.exists()) {
                    try {
                        session.legacyFile.delete();
                    } catch (Exception ignored) {}
                }
            }
        }
    }
""")
with open(main_activity_path, "w", encoding="utf-8") as f:
    f.write(java_code)

service_path = "android/app/src/main/java/com/filmsimpocket/app/ProcessingService.java"
service_code = textwrap.dedent("""\
    package com.filmsimpocket.app;

    import android.app.Notification;
    import android.app.NotificationChannel;
    import android.app.NotificationManager;
    import android.app.PendingIntent;
    import android.app.Service;
    import android.content.Intent;
    import android.content.pm.ServiceInfo;
    import android.os.Build;
    import android.os.IBinder;
    import android.os.PowerManager;

    public class ProcessingService extends Service {
        public static final String CHANNEL_ID = "filmsim_processing";
        public static final int NOTIF_ID = 4201;
        public static final String ACTION_UPDATE = "com.filmsimpocket.app.ACTION_PROC_UPDATE";
        public static final String ACTION_STOP = "com.filmsimpocket.app.ACTION_PROC_STOP";
        public static final String EXTRA_COUNT = "count";
        public static final String EXTRA_LABEL = "label";
        public static final String EXTRA_PROGRESS = "progress";
        public static final String EXTRA_MAX = "max";
        private static final long WAKE_LOCK_TIMEOUT_MS = 30L * 60L * 1000L;

        private NotificationManager nm;
        private PowerManager.WakeLock wakeLock;

        @Override
        public void onCreate() {
            super.onCreate();
            nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
            ensureChannel();
        }

        private void acquireWakeLock() {
            try {
                if (wakeLock == null) {
                    PowerManager pm = (PowerManager) getSystemService(POWER_SERVICE);
                    if (pm != null) {
                        wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "FilmSimPocket:Processing");
                        wakeLock.setReferenceCounted(false);
                    }
                }
                if (wakeLock != null && !wakeLock.isHeld()) {
                    wakeLock.acquire(WAKE_LOCK_TIMEOUT_MS);
                }
            } catch (Exception ignored) {}
        }

        private void releaseWakeLock() {
            try {
                if (wakeLock != null && wakeLock.isHeld()) {
                    wakeLock.release();
                }
            } catch (Exception ignored) {}
        }

        private void ensureChannel() {
            if (Build.VERSION.SDK_INT >= 26 && nm != null) {
                NotificationChannel ch = new NotificationChannel(
                    CHANNEL_ID,
                    "Photo Processing",
                    NotificationManager.IMPORTANCE_LOW
                );
                ch.setDescription("Keeps FilmSim Pocket alive while developing and exporting photos in the background.");
                ch.setShowBadge(false);
                ch.enableVibration(false);
                ch.setSound(null, null);
                nm.createNotificationChannel(ch);
            }
        }

        private Notification buildNotification(int count, String label, int progress, int max) {
            Intent openApp = new Intent(this, MainActivity.class);
            openApp.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
            int pFlags = Build.VERSION.SDK_INT >= 23
                ? (PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE)
                : PendingIntent.FLAG_UPDATE_CURRENT;
            PendingIntent pi = PendingIntent.getActivity(this, 0, openApp, pFlags);

            String title = count > 1
                ? ("Processing " + count + " photos")
                : "Processing photo";
            String text = (label != null && !label.isEmpty())
                ? label
                : "Developing in background…";

            Notification.Builder b = Build.VERSION.SDK_INT >= 26
                ? new Notification.Builder(this, CHANNEL_ID)
                : new Notification.Builder(this);
            boolean determinate = progress >= 0 && max > 0;
            b.setContentTitle(title)
                .setContentText(text)
                .setSmallIcon(android.R.drawable.ic_menu_camera)
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .setProgress(determinate ? max : 0, determinate ? Math.min(max, progress) : 0, !determinate)
                .setContentIntent(pi);
            if (Build.VERSION.SDK_INT >= 31) {
                b.setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE);
            }
            return b.build();
        }

        @Override
        public int onStartCommand(Intent intent, int flags, int startId) {
            String action = intent != null ? intent.getAction() : ACTION_UPDATE;
            if (ACTION_STOP.equals(action)) {
                releaseWakeLock();
                try {
                    if (Build.VERSION.SDK_INT >= 24) {
                        stopForeground(STOP_FOREGROUND_REMOVE);
                    } else {
                        stopForeground(true);
                    }
                } catch (Exception ignored) {}
                stopSelf();
                return START_NOT_STICKY;
            }
            acquireWakeLock();
            int count = intent != null ? Math.max(1, intent.getIntExtra(EXTRA_COUNT, 1)) : 1;
            String label = intent != null ? intent.getStringExtra(EXTRA_LABEL) : "";
            int progress = intent != null ? intent.getIntExtra(EXTRA_PROGRESS, -1) : -1;
            int max = intent != null ? Math.max(1, intent.getIntExtra(EXTRA_MAX, 100)) : 100;
            Notification notif = buildNotification(count, label, progress, max);
            try {
                if (Build.VERSION.SDK_INT >= 29) {
                    startForeground(NOTIF_ID, notif, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
                } else {
                    startForeground(NOTIF_ID, notif);
                }
            } catch (Exception ignored) {
                if (nm != null) {
                    try { nm.notify(NOTIF_ID, notif); } catch (Exception ignored2) {}
                }
            }
            return START_NOT_STICKY;
        }

        @Override
        public void onDestroy() {
            releaseWakeLock();
            super.onDestroy();
        }

        @Override
        public IBinder onBind(Intent intent) {
            return null;
        }
    }
""")
with open(service_path, "w", encoding="utf-8") as f:
    f.write(service_code)

sony_service_path = "android/app/src/main/java/com/filmsimpocket/app/SonyImportService.java"
sony_service_code = textwrap.dedent("""\
    package com.filmsimpocket.app;

    import android.app.Notification;
    import android.app.NotificationChannel;
    import android.app.NotificationManager;
    import android.app.PendingIntent;
    import android.app.Service;
    import android.content.BroadcastReceiver;
    import android.content.ContentResolver;
    import android.content.Context;
    import android.content.Intent;
    import android.content.IntentFilter;
    import android.content.SharedPreferences;
    import android.content.pm.ServiceInfo;
    import android.database.Cursor;
    import android.hardware.usb.UsbConstants;
    import android.hardware.usb.UsbDevice;
    import android.hardware.usb.UsbDeviceConnection;
    import android.hardware.usb.UsbEndpoint;
    import android.hardware.usb.UsbInterface;
    import android.hardware.usb.UsbManager;
    import android.mtp.MtpConstants;
    import android.mtp.MtpDevice;
    import android.mtp.MtpObjectInfo;
    import android.net.ConnectivityManager;
    import android.net.Network;
    import android.net.NetworkCapabilities;
    import android.net.Uri;
    import android.net.DhcpInfo;
    import android.net.wifi.WifiManager;
    import android.os.Build;
    import android.os.IBinder;
    import android.os.PowerManager;
    import android.provider.DocumentsContract;
    import android.util.Base64;
    import java.io.BufferedInputStream;
    import java.io.ByteArrayOutputStream;
    import java.io.File;
    import java.io.FileInputStream;
    import java.io.FileOutputStream;
    import java.io.InputStream;
    import java.io.OutputStream;
    import java.net.DatagramPacket;
    import java.net.DatagramSocket;
    import java.net.HttpURLConnection;
    import java.net.InetAddress;
    import java.net.URL;
    import java.nio.ByteBuffer;
    import java.nio.ByteOrder;
    import java.nio.charset.StandardCharsets;
    import java.security.MessageDigest;
    import java.util.ArrayList;
    import java.util.Arrays;
    import java.util.Collections;
    import java.util.Comparator;
    import java.util.HashMap;
    import java.util.HashSet;
    import java.util.List;
    import java.util.Locale;
    import java.util.Map;
    import java.util.Set;
    import java.util.concurrent.ExecutorService;
    import java.util.concurrent.Executors;
    import java.util.concurrent.atomic.AtomicBoolean;
    import java.util.concurrent.atomic.AtomicInteger;
    import org.json.JSONArray;
    import org.json.JSONObject;

    /**
     * Sony a6400 background import & live tether foreground service.
     * Supports:
     *   - Wi-Fi (Sony ScalarWebAPI / SSDP / Send to Smartphone / Ctrl w/ Smartphone + LiveView + shutter)
     *   - Wired USB PC Remote (Sony PTP 0x9201/0x9209/0xD215 -> instant .ARW RAW / .JPG pull from RAM!)
     *   - Wired USB MTP (browse card, thumbnails, batch import, live handle watcher for .ARW + .JPG)
     *   - SD Card Reader (SAF DocumentTree folder browse & live watcher for .ARW + .JPG)
     */
    public class SonyImportService extends Service {
        public interface Listener {
            void onStatus(String statusJson);
            void onPhotoQueued(String entryJson);
            void onLiveViewFrame(String base64Jpeg);
        }

        public static final String CHANNEL_ID = "filmsim_sony_sync";
        public static final int NOTIF_ID = 4202;
        public static final String ACTION_START = "com.filmsimpocket.app.ACTION_SONY_START";
        public static final String ACTION_STOP = "com.filmsimpocket.app.ACTION_SONY_STOP";
        public static final String ACTION_UPDATE_CONFIG = "com.filmsimpocket.app.ACTION_SONY_UPDATE_CFG";
        public static final String ACTION_IMPORT_ITEMS = "com.filmsimpocket.app.ACTION_SONY_IMPORT_ITEMS";
        private static final String ACTION_USB_PERM = "com.filmsimpocket.app.ACTION_SONY_USB_PERM";

        public static final String EXTRA_CONFIG = "config";
        public static final String EXTRA_SOURCE = "source";
        public static final String EXTRA_ITEMS = "items";

        private static final String PREFS = "filmsim_sony_prefs";
        private static final String KEY_CONFIG = "config_json";
        private static final String KEY_SD_URI = "sd_tree_uri";
        private static final String KEY_SEEN_IDS = "seen_ids";
        private static final int SONY_USB_VENDOR_ID = 0x054C;

        private static volatile Listener listener;
        private static volatile boolean serviceRunning = false;
        private static volatile boolean connected = false;
        private static volatile String activeLink = "none";
        private static volatile String cameraName = "";
        private static volatile String statusMessage = "Service stopped";
        private static final AtomicInteger importedCount = new AtomicInteger(0);
        private static final AtomicInteger spoolSeq = new AtomicInteger(0);
        private static volatile boolean liveViewActive = false;

        private static volatile Context appCtx = null;
        private static volatile String wifiCameraEndpoint = null;
        private static volatile String wifiAvEndpoint = null;
        private static volatile String wifiContentDirUrl = null;
        private static volatile String wifiModeLabel = "Wi-Fi";
        private static volatile String resolvedStorageUri = null;
        private static volatile String wifiLiveViewUrl = null;
        private static volatile String lastWifiError = "";
        private static volatile SonyImportService instance = null;

        private static final ExecutorService actionExec = Executors.newCachedThreadPool();

        private NotificationManager nm;
        private PowerManager.WakeLock wakeLock;
        private WifiManager.WifiLock wifiLock;
        private Thread workerThread;
        private Thread liveViewThread;
        private final AtomicBoolean stopFlag = new AtomicBoolean(false);
        private final AtomicBoolean liveViewStop = new AtomicBoolean(true);
        private final Object usbLock = new Object();
        private UsbDeviceConnection ptpConn;
        private UsbInterface ptpIface;
        private UsbEndpoint ptpIn;
        private UsbEndpoint ptpOut;
        private final AtomicInteger ptpTxId = new AtomicInteger(1);
        private int ptpSessionOpen = 0;
        private boolean usbPermRequested = false;

        private final BroadcastReceiver usbReceiver = new BroadcastReceiver() {
            @Override
            public void onReceive(Context ctx, Intent intent) {
                String act = intent != null ? intent.getAction() : "";
                if (UsbManager.ACTION_USB_DEVICE_DETACHED.equals(act)) {
                    closePtp();
                    if ("usb-ptp".equals(activeLink) || "usb-mtp".equals(activeLink)) {
                        connected = false;
                        activeLink = "none";
                        cameraName = "";
                        emitStatus(ctx, "USB camera disconnected");
                    }
                } else if (ACTION_USB_PERM.equals(act)) {
                    usbPermRequested = false;
                }
            }
        };

        public static void setListener(Listener l) {
            listener = l;
        }

        public static void saveConfigJson(Context ctx, String json) {
            if (ctx == null) return;
            appCtx = ctx.getApplicationContext();
            ctx.getSharedPreferences(PREFS, MODE_PRIVATE).edit().putString(KEY_CONFIG, json != null ? json : "{}").apply();
        }

        private static JSONObject loadConfig(Context ctx) {
            try {
                String raw = ctx.getSharedPreferences(PREFS, MODE_PRIVATE).getString(KEY_CONFIG, "{}");
                return new JSONObject(raw != null ? raw : "{}");
            } catch (Exception e) {
                return new JSONObject();
            }
        }

        public static void saveSdTreeUri(Context ctx, String uriStr) {
            if (ctx == null) return;
            ctx.getSharedPreferences(PREFS, MODE_PRIVATE).edit().putString(KEY_SD_URI, uriStr).apply();
            emitStatus(ctx, "SD folder selected");
        }

        private static String getSdTreeUri(Context ctx) {
            return ctx.getSharedPreferences(PREFS, MODE_PRIVATE).getString(KEY_SD_URI, "");
        }

        private static Set<String> loadSeenIds(Context ctx) {
            Set<String> out = new HashSet<>();
            try {
                String raw = ctx.getSharedPreferences(PREFS, MODE_PRIVATE).getString(KEY_SEEN_IDS, "[]");
                JSONArray arr = new JSONArray(raw != null ? raw : "[]");
                for (int i = 0; i < arr.length(); i++) out.add(arr.optString(i));
            } catch (Exception ignored) {}
            return out;
        }

        private static synchronized void markSeenId(Context ctx, String id) {
            if (id == null || id.isEmpty()) return;
            try {
                SharedPreferences sp = ctx.getSharedPreferences(PREFS, MODE_PRIVATE);
                String raw = sp.getString(KEY_SEEN_IDS, "[]");
                JSONArray arr = new JSONArray(raw != null ? raw : "[]");
                for (int i = 0; i < arr.length(); i++) {
                    if (id.equals(arr.optString(i))) return;
                }
                arr.put(id);
                // Cap history at last 600 items
                if (arr.length() > 600) {
                    JSONArray trimmed = new JSONArray();
                    for (int i = arr.length() - 600; i < arr.length(); i++) trimmed.put(arr.optString(i));
                    arr = trimmed;
                }
                sp.edit().putString(KEY_SEEN_IDS, arr.toString()).apply();
            } catch (Exception ignored) {}
        }

        private static File getSpoolDir(Context ctx) {
            File dir = new File(ctx.getFilesDir(), "sony_spool");
            if (!dir.exists()) dir.mkdirs();
            return dir;
        }

        public static String getStatusJson(Context ctx) {
            if (ctx != null) appCtx = ctx.getApplicationContext();
            try {
                JSONObject o = new JSONObject();
                o.put("running", serviceRunning);
                o.put("connected", connected);
                o.put("activeLink", activeLink);
                o.put("cameraName", cameraName);
                o.put("message", statusMessage);
                o.put("importedCount", importedCount.get());
                o.put("spoolPending", countSpoolFiles(ctx));
                o.put("liveViewActive", liveViewActive);
                String sd = getSdTreeUri(ctx);
                if (sd != null && !sd.isEmpty()) {
                    o.put("sdFolderName", Uri.parse(sd).getLastPathSegment());
                }
                return o.toString();
            } catch (Exception e) {
                return "{}";
            }
        }

        private static void emitStatus(Context ctx, String msg) {
            if (msg != null) statusMessage = msg;
            String json = getStatusJson(ctx);
            Listener l = listener;
            if (l != null) l.onStatus(json);
            SonyImportService svc = instance;
            if (svc != null && serviceRunning) {
                svc.updateNotification(statusMessage);
            }
        }

        private static int countSpoolFiles(Context ctx) {
            if (ctx == null) return 0;
            File[] files = getSpoolDir(ctx).listFiles();
            if (files == null) return 0;
            int c = 0;
            for (File f : files) {
                if (f.getName().endsWith(".meta.json")) c++;
            }
            return c;
        }

        public static String listSpoolJson(Context ctx) {
            JSONArray arr = new JSONArray();
            File[] files = getSpoolDir(ctx).listFiles();
            if (files == null) return "[]";
            Arrays.sort(files, new Comparator<File>() {
                @Override
                public int compare(File a, File b) {
                    return Long.compare(a.lastModified(), b.lastModified());
                }
            });
            for (File f : files) {
                if (!f.getName().endsWith(".meta.json")) continue;
                try {
                    byte[] bytes = readAllBytes(f);
                    JSONObject meta = new JSONObject(new String(bytes, StandardCharsets.UTF_8));
                    arr.put(meta);
                } catch (Exception ignored) {}
            }
            return arr.toString();
        }

        public static int getSpoolFileSize(Context ctx, String id) {
            if (id == null || id.contains("/") || id.contains("..")) return 0;
            File f = new File(getSpoolDir(ctx), id + ".bin");
            return (f.exists() && f.length() <= Integer.MAX_VALUE) ? (int) f.length() : 0;
        }

        public static String readSpoolChunkBase64(Context ctx, String id, int offset, int length) {
            if (id == null || id.contains("/") || id.contains("..") || length <= 0 || offset < 0) return "";
            File f = new File(getSpoolDir(ctx), id + ".bin");
            if (!f.exists()) return "";
            FileInputStream fis = null;
            try {
                fis = new FileInputStream(f);
                long skipped = 0;
                while (skipped < offset) {
                    long n = fis.skip(offset - skipped);
                    if (n <= 0) break;
                    skipped += n;
                }
                byte[] buf = new byte[length];
                int r = fis.read(buf);
                if (r <= 0) return "";
                return Base64.encodeToString(buf, 0, r, Base64.NO_WRAP);
            } catch (Exception e) {
                return "";
            } finally {
                if (fis != null) try { fis.close(); } catch (Exception ignored) {}
            }
        }

        public static void ackSpoolFile(Context ctx, String id) {
            if (id == null || id.contains("/") || id.contains("..")) return;
            File dir = getSpoolDir(ctx);
            try { new File(dir, id + ".bin").delete(); } catch (Exception ignored) {}
            try { new File(dir, id + ".meta.json").delete(); } catch (Exception ignored) {}
            emitStatus(ctx, null);
        }

        private static String queueSpoolBytes(Context ctx, String filename, String mime, String source, byte[] data, String dedupKey) {
            if (data == null || data.length == 0) return null;
            File dir = getSpoolDir(ctx);
            String id = "sony_" + System.currentTimeMillis() + "_" + (spoolSeq.incrementAndGet() % 10000) + "_" + Math.abs(filename.hashCode() % 1000);
            File tmp = new File(dir, id + ".tmp");
            File bin = new File(dir, id + ".bin");
            File meta = new File(dir, id + ".meta.json");
            FileOutputStream fos = null;
            try {
                fos = new FileOutputStream(tmp);
                fos.write(data);
                fos.flush();
                fos.close();
                fos = null;
                if (!tmp.renameTo(bin)) return null;
                return finalizeSpoolMeta(ctx, id, filename, mime, source, data.length, meta, dedupKey);
            } catch (Exception e) {
                try { tmp.delete(); } catch (Exception ignored) {}
                return null;
            } finally {
                if (fos != null) try { fos.close(); } catch (Exception ignored) {}
            }
        }

        private static String finalizeSpoolMeta(Context ctx, String id, String filename, String mime, String source, long sizeBytes, File meta, String dedupKey) throws Exception {
            JSONObject obj = new JSONObject();
            obj.put("id", id);
            obj.put("filename", filename);
            obj.put("mime", mime);
            obj.put("source", source);
            obj.put("sizeBytes", sizeBytes);
            obj.put("timestamp", System.currentTimeMillis());
            FileOutputStream mfos = new FileOutputStream(meta);
            try {
                mfos.write(obj.toString().getBytes(StandardCharsets.UTF_8));
                mfos.flush();
            } finally {
                mfos.close();
            }
            if (dedupKey != null && !dedupKey.isEmpty()) markSeenId(ctx, dedupKey);
            importedCount.incrementAndGet();
            String json = obj.toString();
            Listener l = listener;
            if (l != null) l.onPhotoQueued(json);
            String szLabel = sizeBytes >= (1024L * 1024L)
                ? String.format(Locale.US, " (%.1f MB)", sizeBytes / (1024.0 * 1024.0))
                : (sizeBytes >= 1024L ? (" (" + (sizeBytes / 1024L) + " KB)") : "");
            emitStatus(ctx, "Imported " + filename + szLabel);
            return id;
        }

        private static boolean matchesFormat(String filename, String pref) {
            String low = filename.toLowerCase(Locale.US);
            boolean isRaw = low.endsWith(".arw") || low.endsWith(".dng");
            boolean isJpg = low.endsWith(".jpg") || low.endsWith(".jpeg");
            if (!isRaw && !isJpg) return false;
            if ("raw".equals(pref)) return isRaw;
            if ("jpg".equals(pref)) return isJpg;
            return true;
        }

        private static String guessMime(String filename) {
            String low = filename.toLowerCase(Locale.US);
            if (low.endsWith(".arw")) return "image/x-sony-arw";
            if (low.endsWith(".dng")) return "image/x-adobe-dng";
            return "image/jpeg";
        }

        public static String probeNow(Context ctx) {
            if (ctx != null) appCtx = ctx.getApplicationContext();
            if (findSonyUsbDevice(ctx) != null) {
                connected = true;
                if (!"usb-ptp".equals(activeLink)) activeLink = "usb-mtp";
                cameraName = "Sony a6400 (USB)";
                emitStatus(ctx, "Sony camera detected on USB");
                return getStatusJson(ctx);
            }
            if (discoverWifiCamera(ctx)) {
                connected = true;
                activeLink = "wifi";
                cameraName = "Sony a6400 (" + wifiModeLabel + ")";
                emitStatus(ctx, "Connected to Sony a6400 via " + wifiModeLabel);
                return getStatusJson(ctx);
            }
            String sd = getSdTreeUri(ctx);
            if (sd != null && !sd.isEmpty()) {
                connected = true;
                activeLink = "sd";
                cameraName = "SD Card Reader";
                emitStatus(ctx, "Ready to import from SD folder");
                return getStatusJson(ctx);
            }
            String msg = (lastWifiError != null && !lastWifiError.isEmpty())
                ? lastWifiError
                : "No Sony camera found yet";
            emitStatus(ctx, msg);
            return getStatusJson(ctx);
        }

        public static String browseMedia(Context ctx, String source) {
            if (ctx != null) appCtx = ctx.getApplicationContext();
            JSONObject out = new JSONObject();
            JSONArray items = new JSONArray();
            try {
                JSONObject cfg = loadConfig(ctx);
                String pref = cfg.optString("format", "raw+jpg");
                String src = source;
                if ("auto".equals(src)) {
                    if (findSonyUsbDevice(ctx) != null) src = "usb";
                    else if (discoverWifiCamera(ctx)) src = "wifi";
                    else if (!getSdTreeUri(ctx).isEmpty()) src = "sd";
                    else src = "wifi";
                }
                if ("usb".equals(src)) {
                    browseUsbMtp(ctx, pref, items, out);
                } else if ("sd".equals(src)) {
                    browseSdTree(ctx, pref, items, out);
                } else {
                    browseWifi(ctx, items, out);
                }
                out.put("items", items);
            } catch (Exception e) {
                try { out.put("error", e.getMessage()); out.put("items", items); } catch (Exception ignored) {}
            }
            return out.toString();
        }

        private static void browseWifi(Context ctx, JSONArray items, JSONObject out) throws Exception {
            if (wifiAvEndpoint == null && wifiContentDirUrl == null && !discoverWifiCamera(ctx)) {
                out.put("error", (lastWifiError != null && !lastWifiError.isEmpty())
                    ? lastWifiError
                    : "Connect phone Wi-Fi to your Sony a6400 first (DIRECT-…).");
                return;
            }
            if (wifiAvEndpoint == null && wifiContentDirUrl == null) {
                out.put("error", "Connected in remote shutter mode only (no card browser). Use Auto-Pull or switch a6400 to Send to Smartphone.");
                return;
            }
            List<JSONObject> found = fetchWifiMediaList(ctx, 50, true);
            for (JSONObject it : found) {
                items.put(it);
            }
            if (found.isEmpty()) {
                String err = (lastWifiError != null && !lastWifiError.isEmpty())
                    ? lastWifiError
                    : "Connected via " + wifiModeLabel + ", but no photos were returned by the camera.";
                out.put("error", err);
            }
        }

        private static UsbDevice findSonyUsbDevice(Context ctx) {
            try {
                UsbManager um = (UsbManager) ctx.getSystemService(Context.USB_SERVICE);
                if (um == null) return null;
                for (UsbDevice dev : um.getDeviceList().values()) {
                    if (dev.getVendorId() == SONY_USB_VENDOR_ID) return dev;
                    for (int i = 0; i < dev.getInterfaceCount(); i++) {
                        if (dev.getInterface(i).getInterfaceClass() == UsbConstants.USB_CLASS_STILL_IMAGE) {
                            return dev;
                        }
                    }
                }
            } catch (Exception ignored) {}
            return null;
        }

        private static void browseUsbMtp(Context ctx, String pref, JSONArray items, JSONObject out) {
            UsbManager um = (UsbManager) ctx.getSystemService(Context.USB_SERVICE);
            UsbDevice dev = findSonyUsbDevice(ctx);
            if (um == null || dev == null) {
                try { out.put("error", "No Sony USB camera detected. Connect via USB-C/OTG cable."); } catch (Exception ignored) {}
                return;
            }
            if (!um.hasPermission(dev)) {
                try {
                    int pFlags = Build.VERSION.SDK_INT >= 31
                        ? (PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_MUTABLE)
                        : PendingIntent.FLAG_UPDATE_CURRENT;
                    PendingIntent pi = PendingIntent.getBroadcast(ctx, 0, new Intent(ACTION_USB_PERM), pFlags);
                    um.requestPermission(dev, pi);
                    out.put("error", "Grant USB permission on the prompt, then tap Refresh.");
                } catch (Exception ignored) {}
                return;
            }
            MtpDevice mtp = new MtpDevice(dev);
            UsbDeviceConnection conn = um.openDevice(dev);
            if (conn == null || !mtp.open(conn)) {
                if (conn != null) conn.close();
                try { out.put("error", "Switch camera USB mode to MTP to browse the SD card."); } catch (Exception ignored) {}
                return;
            }
            try {
                int[] storages = mtp.getStorageIds();
                if (storages == null || storages.length == 0) return;
                Set<String> seen = loadSeenIds(ctx);
                int added = 0;
                for (int sid : storages) {
                    int[] handles = mtp.getObjectHandles(sid, 0, 0);
                    if (handles == null) continue;
                    for (int i = handles.length - 1; i >= 0 && added < 80; i--) {
                        int h = handles[i];
                        MtpObjectInfo info = mtp.getObjectInfo(h);
                        if (info == null) continue;
                        String name = info.getName();
                        if (name == null || !matchesFormat(name, pref)) continue;
                        String low = name.toLowerCase(Locale.US);
                        String key = "usb:" + name + ":" + info.getCompressedSizeLong();
                        JSONObject it = new JSONObject();
                        it.put("id", String.valueOf(h));
                        it.put("name", name);
                        it.put("source", "usb");
                        it.put("isRaw", low.endsWith(".arw") || low.endsWith(".dng"));
                        it.put("sizeBytes", info.getCompressedSizeLong());
                        it.put("dateMs", info.getDateModified());
                        it.put("imported", seen.contains(key));
                        byte[] tb = mtp.getThumbnail(h);
                        if (tb != null && tb.length > 0 && tb.length < 180_000) {
                            it.put("thumbDataUrl", "data:image/jpeg;base64," + Base64.encodeToString(tb, Base64.NO_WRAP));
                        }
                        items.put(it);
                        added++;
                    }
                }
            } catch (Exception e) {
                try { out.put("error", e.getMessage()); } catch (Exception ignored) {}
            } finally {
                try { mtp.close(); } catch (Exception ignored) {}
            }
        }

        private static void browseSdTree(Context ctx, String pref, JSONArray items, JSONObject out) {
            String uriStr = getSdTreeUri(ctx);
            if (uriStr == null || uriStr.isEmpty()) {
                try { out.put("error", "Pick your SD card DCIM folder first."); } catch (Exception ignored) {}
                return;
            }
            try {
                Uri tree = Uri.parse(uriStr);
                List<JSONObject> found = new ArrayList<>();
                Set<String> seen = loadSeenIds(ctx);
                collectSdDocs(ctx.getContentResolver(), tree, DocumentsContract.getTreeDocumentId(tree), pref, seen, found, 0);
                Collections.sort(found, new Comparator<JSONObject>() {
                    @Override
                    public int compare(JSONObject a, JSONObject b) {
                        return Long.compare(b.optLong("dateMs", 0), a.optLong("dateMs", 0));
                    }
                });
                int lim = Math.min(120, found.size());
                for (int i = 0; i < lim; i++) items.put(found.get(i));
            } catch (Exception e) {
                try { out.put("error", "SD folder access expired — please pick it again."); } catch (Exception ignored) {}
            }
        }

        private static void collectSdDocs(ContentResolver cr, Uri tree, String parentDocId, String pref, Set<String> seen, List<JSONObject> out, int depth) {
            if (depth > 3 || out.size() >= 250) return;
            Uri children = DocumentsContract.buildChildDocumentsUriUsingTree(tree, parentDocId);
            Cursor cur = null;
            try {
                cur = cr.query(children, new String[]{
                    DocumentsContract.Document.COLUMN_DOCUMENT_ID,
                    DocumentsContract.Document.COLUMN_DISPLAY_NAME,
                    DocumentsContract.Document.COLUMN_MIME_TYPE,
                    DocumentsContract.Document.COLUMN_SIZE,
                    DocumentsContract.Document.COLUMN_LAST_MODIFIED
                }, null, null, null);
                if (cur == null) return;
                while (cur.moveToNext() && out.size() < 250) {
                    String docId = cur.getString(0);
                    String name = cur.getString(1);
                    String mime = cur.getString(2);
                    long size = cur.getLong(3);
                    long mod = cur.getLong(4);
                    if (DocumentsContract.Document.MIME_TYPE_DIR.equals(mime)) {
                        collectSdDocs(cr, tree, docId, pref, seen, out, depth + 1);
                    } else if (name != null && matchesFormat(name, pref)) {
                        Uri docUri = DocumentsContract.buildDocumentUriUsingTree(tree, docId);
                        String key = "sd:" + name + ":" + size;
                        JSONObject it = new JSONObject();
                        it.put("id", docUri.toString());
                        it.put("name", name);
                        it.put("source", "sd");
                        it.put("isRaw", name.toLowerCase(Locale.US).endsWith(".arw") || name.toLowerCase(Locale.US).endsWith(".dng"));
                        it.put("sizeBytes", size);
                        it.put("dateMs", mod);
                        it.put("url", docUri.toString());
                        it.put("imported", seen.contains(key));
                        out.add(it);
                    }
                }
            } catch (Exception ignored) {
            } finally {
                if (cur != null) try { cur.close(); } catch (Exception ignored) {}
            }
        }

        public static void requestLiveView(final Context ctx, final boolean enable) {
            if (ctx != null) appCtx = ctx.getApplicationContext();
            liveViewActive = enable;
            SonyImportService svc = instance;
            if (enable) {
                if (svc != null) svc.startLiveViewLoop();
                else {
                    actionExec.execute(new Runnable() {
                        @Override
                        public void run() {
                            if (!discoverWifiCamera(ctx)) return;
                            if (instance != null) instance.startLiveViewLoop();
                        }
                    });
                }
            } else {
                if (svc != null) svc.stopLiveViewLoop();
                actionExec.execute(new Runnable() {
                    @Override
                    public void run() {
                        if (wifiCameraEndpoint != null) {
                            sonyJsonRpc(wifiCameraEndpoint, "stopLiveview", new JSONArray());
                        }
                    }
                });
            }
        }

        public static void triggerShutterAsync(final Context ctx) {
            if (ctx != null) appCtx = ctx.getApplicationContext();
            actionExec.execute(new Runnable() {
                @Override
                public void run() {
                    SonyImportService svc = instance;
                    if (svc != null && "usb-ptp".equals(activeLink)) {
                        svc.triggerPtpShutter();
                        return;
                    }
                    if (wifiCameraEndpoint == null && !discoverWifiCamera(ctx)) {
                        emitStatus(ctx, "No camera connected for remote shutter");
                        return;
                    }
                    if (wifiCameraEndpoint == null) {
                        emitStatus(ctx, "Switch a6400 to Ctrl w/ Smartphone for remote shutter");
                        return;
                    }
                    try {
                        sonyJsonRpc(wifiCameraEndpoint, "startRecMode", new JSONArray());
                        JSONObject cfgSh = loadConfig(ctx);
                        ensurePostviewImageSize(wifiCameraEndpoint, cfgSh.optString("wifiPostviewSize", "Original"));
                        JSONObject res = sonyJsonRpc(wifiCameraEndpoint, "actTakePicture", new JSONArray());
                        if (res != null && res.has("result")) {
                            JSONArray resArr = res.optJSONArray("result");
                            JSONArray urls = resArr != null ? resArr.optJSONArray(0) : null;
                            if (urls != null) {
                                for (int i = 0; i < urls.length(); i++) {
                                    String u = urls.optString(i, "");
                                    if (!u.isEmpty()) {
                                        byte[] jpg = httpGetBytes(u, 45000);
                                        if (jpg != null && jpg.length > 0) {
                                            String fname = "A6400_" + System.currentTimeMillis() + ".JPG";
                                            queueSpoolBytes(ctx, fname, "image/jpeg", "wifi", jpg, "wifi:" + u);
                                        }
                                    }
                                }
                            }
                        }
                    } catch (Exception e) {
                        emitStatus(ctx, "Shutter failed: " + e.getMessage());
                    }
                }
            });
        }

        // ---------------- Sony Wi-Fi Network Binding + ScalarWebAPI + UPnP ContentDirectory ----------------
        private static Network findWifiNetwork(Context ctx) {
            Context c = ctx != null ? ctx : appCtx;
            if (c == null || Build.VERSION.SDK_INT < 21) return null;
            try {
                ConnectivityManager cm = (ConnectivityManager) c.getSystemService(Context.CONNECTIVITY_SERVICE);
                if (cm == null) return null;
                Network fallback = null;
                for (Network n : cm.getAllNetworks()) {
                    NetworkCapabilities caps = cm.getNetworkCapabilities(n);
                    if (caps != null && caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)) {
                        if (Build.VERSION.SDK_INT >= 23 && !caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)) {
                            return n;
                        }
                        fallback = n;
                    }
                }
                return fallback;
            } catch (Exception ignored) {
                return null;
            }
        }

        private static String getWifiGatewayIp(Context ctx) {
            Context c = ctx != null ? ctx : appCtx;
            if (c == null) return null;
            try {
                WifiManager wm = (WifiManager) c.getApplicationContext().getSystemService(Context.WIFI_SERVICE);
                if (wm == null) return null;
                DhcpInfo d = wm.getDhcpInfo();
                if (d == null || d.gateway == 0) return null;
                int ip = d.gateway;
                return (ip & 0xFF) + "." + ((ip >> 8) & 0xFF) + "." + ((ip >> 16) & 0xFF) + "." + ((ip >> 24) & 0xFF);
            } catch (Exception ignored) {
                return null;
            }
        }

        private static HttpURLConnection openWifiHttp(String urlStr) throws Exception {
            URL url = new URL(urlStr);
            Network wifiNet = findWifiNetwork(appCtx);
            HttpURLConnection conn;
            if (wifiNet != null && Build.VERSION.SDK_INT >= 21) {
                try {
                    conn = (HttpURLConnection) wifiNet.openConnection(url);
                } catch (Exception e) {
                    conn = (HttpURLConnection) url.openConnection();
                }
            } else {
                conn = (HttpURLConnection) url.openConnection();
            }
            conn.setInstanceFollowRedirects(true);
            return conn;
        }

        private static boolean discoverWifiCamera() {
            return discoverWifiCamera(appCtx);
        }

        private static boolean discoverWifiCamera(Context ctx) {
            if (ctx != null) appCtx = ctx.getApplicationContext();
            // Re-validate cached endpoints first
            if (wifiCameraEndpoint != null) {
                if (sonyJsonRpc(wifiCameraEndpoint, "getVersions", new JSONArray()) != null) return true;
                wifiCameraEndpoint = null;
            }
            if (wifiAvEndpoint != null) {
                if (sonyJsonRpc(wifiAvEndpoint, "getVersions", new JSONArray()) != null) return true;
                wifiAvEndpoint = null;
                resolvedStorageUri = null;
            }
            if (wifiContentDirUrl != null) {
                if (soapBrowseContentDir(wifiContentDirUrl, "0", 1, "BrowseMetadata") != null) return true;
                wifiContentDirUrl = null;
            }

            String gw = getWifiGatewayIp(appCtx);
            List<String> hosts = new ArrayList<>();
            hosts.add("192.168.122.1");
            if (gw != null && !gw.isEmpty() && !hosts.contains(gw)) hosts.add(gw);

            // 1. Direct ScalarWebAPI JSON-RPC probe (fast, bypasses blocked multicast)
            String[] camPorts = new String[]{"8080", "10000"};
            for (String host : hosts) {
                for (String port : camPorts) {
                    String camEp = "http://" + host + ":" + port + "/sony/camera";
                    if (sonyJsonRpc(camEp, "getVersions", new JSONArray()) != null) {
                        wifiCameraEndpoint = camEp;
                        String avCand = "http://" + host + ":" + port + "/sony/avContent";
                        if (sonyJsonRpc(avCand, "getVersions", new JSONArray()) != null) {
                            wifiAvEndpoint = avCand;
                        }
                        wifiModeLabel = "Ctrl w/ Smartphone";
                        lastWifiError = "";
                        return true;
                    }
                    String avEp = "http://" + host + ":" + port + "/sony/avContent";
                    if (sonyJsonRpc(avEp, "getVersions", new JSONArray()) != null) {
                        wifiAvEndpoint = avEp;
                        wifiModeLabel = "Send to Smartphone";
                        lastWifiError = "";
                        return true;
                    }
                }
            }

            // 2. Direct dd.xml / UPnP device descriptor probe (works even if SSDP UDP is blocked)
            List<String> ddUrls = new ArrayList<>();
            String[] ddPaths = new String[]{
                ":64321/dd.xml",
                ":60152/dd.xml",
                ":61000/dd.xml",
                ":64321/DmsDesc.xml",
                ":60152/description.xml",
                ":10000/dd.xml",
                ":8080/dd.xml",
                ":64321/scalarwebapi_dd.xml"
            };
            for (String host : hosts) {
                for (String p : ddPaths) ddUrls.add("http://" + host + p);
            }

            // 3. SSDP multicast discovery over the Wi-Fi Network with MulticastLock
            for (String discovered : ssdpDiscoverAllDdXmls(appCtx)) {
                if (!ddUrls.contains(discovered)) ddUrls.add(0, discovered);
            }

            String foundCam = null;
            String foundAv = null;
            String foundCd = null;
            for (String ddUrl : ddUrls) {
                byte[] xmlBytes = httpGetBytes(ddUrl, 1600);
                if (xmlBytes == null || xmlBytes.length < 40) continue;
                String xml = new String(xmlBytes, StandardCharsets.UTF_8);
                // Parse ScalarWebAPI endpoints
                String actionBase = parseXmlTag(xml, "av:X_ScalarWebAPI_ActionList_URL");
                if (actionBase == null || actionBase.isEmpty()) {
                    actionBase = parseXmlTag(xml, "X_ScalarWebAPI_ActionList_URL");
                }
                if (actionBase != null && !actionBase.isEmpty()) {
                    if (!actionBase.endsWith("/")) actionBase += "/";
                    if (xml.contains(">camera<") || xml.contains("camera")) {
                        String cand = actionBase + "camera";
                        if (foundCam == null && sonyJsonRpc(cand, "getVersions", new JSONArray()) != null) {
                            foundCam = cand;
                        }
                    }
                    if (xml.contains(">avContent<") || xml.contains("avContent")) {
                        String cand = actionBase + "avContent";
                        if (foundAv == null && sonyJsonRpc(cand, "getVersions", new JSONArray()) != null) {
                            foundAv = cand;
                        }
                    }
                }
                // Parse UPnP ContentDirectory:1 controlURL (Sony a6400 Send to Smartphone!)
                String cdCtrl = parseUpnpControlUrl(xml, ddUrl, "ContentDirectory");
                if (cdCtrl != null && !cdCtrl.isEmpty() && foundCd == null) {
                    foundCd = cdCtrl;
                }
                if (foundAv != null || foundCd != null) break;
            }

            if (foundCam != null || foundAv != null || foundCd != null) {
                wifiCameraEndpoint = foundCam;
                wifiAvEndpoint = foundAv;
                wifiContentDirUrl = foundCd;
                if (foundCam != null) wifiModeLabel = "Ctrl w/ Smartphone";
                else wifiModeLabel = "Send to Smartphone";
                lastWifiError = "";
                return true;
            }

            Network wifiNet = findWifiNetwork(appCtx);
            if (wifiNet != null) {
                lastWifiError = "Wi-Fi hotspot connected (" + (gw != null ? gw : "no gateway") + "), but no Sony photo service responded. Open 'Send to Smartphone' or 'Ctrl w/ Smartphone' on the a6400.";
            } else {
                lastWifiError = "Connect phone Wi-Fi to your Sony a6400 hotspot (DIRECT-…) first.";
            }
            return false;
        }

        private static List<String> ssdpDiscoverAllDdXmls(Context ctx) {
            List<String> out = new ArrayList<>();
            DatagramSocket sock = null;
            WifiManager.MulticastLock mLock = null;
            try {
                if (ctx != null) {
                    WifiManager wm = (WifiManager) ctx.getApplicationContext().getSystemService(Context.WIFI_SERVICE);
                    if (wm != null) {
                        mLock = wm.createMulticastLock("FilmSimPocket:SSDP");
                        mLock.setReferenceCounted(false);
                        mLock.acquire();
                    }
                }
                sock = new DatagramSocket();
                Network wifiNet = findWifiNetwork(ctx);
                if (wifiNet != null && Build.VERSION.SDK_INT >= 23) {
                    try { wifiNet.bindSocket(sock); } catch (Exception ignored) {}
                }
                sock.setSoTimeout(700);
                InetAddress group = InetAddress.getByName("239.255.255.250");
                String[] targets = new String[]{
                    "urn:schemas-sony-com:service:ScalarWebAPI:1",
                    "urn:schemas-upnp-org:service:ContentDirectory:1",
                    "ssdp:all"
                };
                for (String st : targets) {
                    String msg = "M-SEARCH * HTTP/1.1\\r\\n"
                        + "HOST: 239.255.255.250:1900\\r\\n"
                        + "MAN: \\\"ssdp:discover\\\"\\r\\n"
                        + "MX: 1\\r\\n"
                        + "ST: " + st + "\\r\\n\\r\\n";
                    byte[] send = msg.getBytes(StandardCharsets.UTF_8);
                    sock.send(new DatagramPacket(send, send.length, group, 1900));
                }
                long deadline = System.currentTimeMillis() + 1800L;
                byte[] buf = new byte[4096];
                while (System.currentTimeMillis() < deadline && out.size() < 12) {
                    DatagramPacket pkt = new DatagramPacket(buf, buf.length);
                    try {
                        sock.receive(pkt);
                    } catch (Exception timeout) {
                        break;
                    }
                    String resp = new String(pkt.getData(), 0, pkt.getLength(), StandardCharsets.UTF_8);
                    for (String line : resp.split("\\r?\\n")) {
                        if (line.toLowerCase(Locale.US).startsWith("location:")) {
                            String loc = line.substring(9).trim();
                            if (!loc.isEmpty() && !out.contains(loc)) out.add(loc);
                        }
                    }
                }
            } catch (Exception ignored) {
            } finally {
                if (sock != null) try { sock.close(); } catch (Exception ignored) {}
                if (mLock != null && mLock.isHeld()) try { mLock.release(); } catch (Exception ignored) {}
            }
            return out;
        }

        private static String parseUpnpControlUrl(String xml, String ddUrl, String serviceKeyword) {
            int idx = 0;
            while (true) {
                int sStart = xml.indexOf("<service>", idx);
                if (sStart < 0) sStart = xml.indexOf("<service ", idx);
                if (sStart < 0) break;
                int sEnd = xml.indexOf("</service>", sStart);
                if (sEnd < 0) break;
                String block = xml.substring(sStart, sEnd);
                if (block.contains(serviceKeyword)) {
                    String ctrl = parseXmlTag(block, "controlURL");
                    if (ctrl != null && !ctrl.isEmpty()) {
                        if (ctrl.startsWith("http://") || ctrl.startsWith("https://")) return ctrl;
                        try {
                            URL base = new URL(ddUrl);
                            return new URL(base, ctrl).toString();
                        } catch (Exception ignored) {
                            return ctrl;
                        }
                    }
                }
                idx = sEnd + 10;
            }
            return null;
        }

        private static String parseXmlTag(String xml, String tag) {
            String open = "<" + tag + ">";
            String close = "</" + tag + ">";
            int a = xml.indexOf(open);
            if (a < 0) return null;
            int b = xml.indexOf(close, a + open.length());
            if (b < 0) return null;
            return xml.substring(a + open.length(), b).trim();
        }

        private static String unescapeXml(String s) {
            if (s == null) return "";
            return s.replace("&lt;", "<")
                .replace("&gt;", ">")
                .replace("&quot;", "\\\"")
                .replace("&apos;", "'")
                .replace("&amp;", "&");
        }

        private static String soapBrowseContentDir(String controlUrl, String objectId, int requestedCount, String browseFlag) {
            HttpURLConnection conn = null;
            try {
                String soap = "<?xml version=\\\"1.0\\\" encoding=\\\"utf-8\\\"?>"
                    + "<s:Envelope xmlns:s=\\\"http://schemas.xmlsoap.org/soap/envelope/\\\" s:encodingStyle=\\\"http://schemas.xmlsoap.org/soap/encoding/\\\">"
                    + "<s:Body>"
                    + "<u:Browse xmlns:u=\\\"urn:schemas-upnp-org:service:ContentDirectory:1\\\">"
                    + "<ObjectID>" + objectId + "</ObjectID>"
                    + "<BrowseFlag>" + browseFlag + "</BrowseFlag>"
                    + "<Filter>*</Filter>"
                    + "<StartingIndex>0</StartingIndex>"
                    + "<RequestedCount>" + requestedCount + "</RequestedCount>"
                    + "<SortCriteria></SortCriteria>"
                    + "</u:Browse>"
                    + "</s:Body></s:Envelope>";
                byte[] body = soap.getBytes(StandardCharsets.UTF_8);
                conn = openWifiHttp(controlUrl);
                conn.setRequestMethod("POST");
                conn.setDoOutput(true);
                conn.setConnectTimeout(2500);
                conn.setReadTimeout(6000);
                conn.setRequestProperty("Content-Type", "text/xml; charset=\\\"utf-8\\\"");
                conn.setRequestProperty("SOAPACTION", "\\\"urn:schemas-upnp-org:service:ContentDirectory:1#Browse\\\"");
                OutputStream os = conn.getOutputStream();
                os.write(body);
                os.close();
                if (conn.getResponseCode() != 200) return null;
                byte[] resp = readAllBytes(conn.getInputStream());
                return new String(resp, StandardCharsets.UTF_8);
            } catch (Exception e) {
                return null;
            } finally {
                if (conn != null) conn.disconnect();
            }
        }

        private static List<JSONObject> fetchWifiMediaList(Context ctx, int maxItems, boolean includeThumbs) {
            List<JSONObject> results = new ArrayList<>();
            Set<String> seen = loadSeenIds(ctx);
            // A) Sony ScalarWebAPI avContent
            if (wifiAvEndpoint != null) {
                try {
                    fetchAvContentPhotos(wifiAvEndpoint, maxItems, includeThumbs, seen, results);
                } catch (Exception e) {
                    lastWifiError = "avContent error: " + e.getMessage();
                }
            }
            // B) UPnP ContentDirectory SOAP (Sony a6400 Send to Smartphone)
            if (results.isEmpty() && wifiContentDirUrl != null) {
                try {
                    fetchUpnpContentDirPhotos(wifiContentDirUrl, maxItems, includeThumbs, seen, results);
                } catch (Exception e) {
                    lastWifiError = "ContentDirectory error: " + e.getMessage();
                }
            }
            if (!results.isEmpty()) lastWifiError = "";
            return results;
        }

        private static void fetchAvContentPhotos(String avEp, int maxItems, boolean includeThumbs, Set<String> seen, List<JSONObject> out) throws Exception {
            List<String> storageUris = new ArrayList<>();
            if (resolvedStorageUri != null && !resolvedStorageUri.isEmpty()) {
                storageUris.add(resolvedStorageUri);
            } else {
                JSONObject srcRes = sonyJsonRpc(avEp, "getSourceList",
                    new JSONArray().put(new JSONObject().put("scheme", "storage")));
                if (srcRes != null && srcRes.has("result")) {
                    JSONArray srcArr = srcRes.optJSONArray("result");
                    JSONArray list = srcArr != null ? srcArr.optJSONArray(0) : null;
                    if (list != null) {
                        for (int i = 0; i < list.length(); i++) {
                            JSONObject s = list.optJSONObject(i);
                            if (s != null) {
                                String u = s.optString("source", "");
                                if (!u.isEmpty() && !storageUris.contains(u)) storageUris.add(u);
                            }
                        }
                    }
                }
            }
            if (!storageUris.contains("storage:memoryCard1")) storageUris.add("storage:memoryCard1");
            if (!storageUris.contains("storage:memoryCard2")) storageUris.add("storage:memoryCard2");

            for (String rootUri : storageUris) {
                List<String> queue = new ArrayList<>();
                queue.add(rootUri);
                Set<String> visited = new HashSet<>();
                int expanded = 0;
                while (!queue.isEmpty() && out.size() < maxItems && expanded < 8) {
                    String uri = queue.remove(0);
                    if (!visited.add(uri)) continue;
                    expanded++;
                    JSONObject res = sonyJsonRpc(avEp, "getContentList",
                        new JSONArray().put(new JSONObject()
                            .put("uri", uri)
                            .put("stIdx", 0)
                            .put("cnt", maxItems)
                            .put("view", "flat")
                            .put("sort", "descending")));
                    JSONArray list = null;
                    if (res != null && res.has("result")) {
                        JSONArray rArr = res.optJSONArray("result");
                        list = rArr != null ? rArr.optJSONArray(0) : null;
                    }
                    if (list == null) {
                        // Retry minimal params (some Sony firmware rejects view/sort)
                        res = sonyJsonRpc(avEp, "getContentList",
                            new JSONArray().put(new JSONObject()
                                .put("uri", uri)
                                .put("stIdx", 0)
                                .put("cnt", maxItems)));
                        if (res != null && res.has("result")) {
                            JSONArray rArr = res.optJSONArray("result");
                            list = rArr != null ? rArr.optJSONArray(0) : null;
                        }
                    }
                    if (list == null) continue;
                    for (int i = 0; i < list.length() && out.size() < maxItems; i++) {
                        JSONObject c = list.optJSONObject(i);
                        if (c == null) continue;
                        String cUri = c.optString("uri", "");
                        JSONObject content = c.optJSONObject("content");
                        if (content == null) {
                            // Folder/date container — recurse newest
                            if (!cUri.isEmpty() && !visited.contains(cUri)) queue.add(0, cUri);
                            continue;
                        }
                        JSONArray orig = content.optJSONArray("original");
                        String url = "";
                        long bestOrigScore = -1L;
                        long bestOrigBytes = 0L;
                        if (orig != null) {
                            for (int oIdx = 0; oIdx < orig.length(); oIdx++) {
                                JSONObject oe = orig.optJSONObject(oIdx);
                                if (oe == null) continue;
                                String candUrl = oe.optString("url", "");
                                if (candUrl.isEmpty()) continue;
                                String lowU = candUrl.toLowerCase(Locale.US);
                                long sz = oe.optLong("size", 0L);
                                String stObj = oe.optString("stillObject", "").toLowerCase(Locale.US);
                                long score = 100L;
                                if (lowU.contains("thumb") || lowU.contains("_tn.") || lowU.contains("/tn_")) score = 1L;
                                else if (lowU.contains("size=org") || lowU.contains("size=original") || lowU.contains("/org_") || lowU.contains("org_")) score = 500L;
                                else if (lowU.contains("size=2m") || lowU.contains("size=scn") || lowU.contains("size=medium") || lowU.contains("size=small")) score = 40L;
                                else if (lowU.contains("size=lrg") || lowU.contains("size=large") || lowU.contains("/lrg_")) score = 200L;
                                if (stObj.contains("jpeg")) score += 20L;
                                if (sz > 0) score += Math.min(200L, sz / 200_000L);
                                if (score > bestOrigScore || (score == bestOrigScore && sz > bestOrigBytes)) {
                                    bestOrigScore = score;
                                    bestOrigBytes = sz;
                                    url = candUrl;
                                }
                            }
                        }
                        if (url.isEmpty()) continue;
                        resolvedStorageUri = rootUri;
                        String fileNo = c.optString("fileNo", "DSC" + (out.size() + 1));
                        String name = fileNo.toUpperCase(Locale.US).endsWith(".JPG") ? fileNo : (fileNo + ".JPG");
                        String id = "wifi:" + (!cUri.isEmpty() ? cUri : url);
                        JSONObject it = new JSONObject();
                        it.put("id", id);
                        it.put("name", name);
                        it.put("source", "wifi");
                        it.put("isRaw", false);
                        it.put("sizeBytes", bestOrigBytes);
                        it.put("url", url);
                        it.put("imported", seen.contains(id));
                        if (includeThumbs) {
                            String thumbUrl = content.optString("thumbnailUrl", "");
                            if (!thumbUrl.isEmpty()) {
                                byte[] tb = httpGetBytes(thumbUrl, 2500);
                                if (tb != null && tb.length > 0 && tb.length < 180_000) {
                                    it.put("thumbDataUrl", "data:image/jpeg;base64," + Base64.encodeToString(tb, Base64.NO_WRAP));
                                }
                            }
                        }
                        out.add(it);
                    }
                }
                if (!out.isEmpty()) return;
            }
        }

        private static void fetchUpnpContentDirPhotos(String cdUrl, int maxItems, boolean includeThumbs, Set<String> seen, List<JSONObject> out) throws Exception {
            List<String> containers = new ArrayList<>();
            containers.add("0");
            Set<String> visited = new HashSet<>();
            int browsed = 0;
            while (!containers.isEmpty() && out.size() < maxItems && browsed < 10) {
                String objId = containers.remove(0);
                if (!visited.add(objId)) continue;
                browsed++;
                String soapResp = soapBrowseContentDir(cdUrl, objId, 100, "BrowseDirectChildren");
                if (soapResp == null) continue;
                String didlRaw = parseXmlTag(soapResp, "Result");
                if (didlRaw == null || didlRaw.isEmpty()) continue;
                String didl = unescapeXml(didlRaw);

                // Queue child containers (prepend newest last-seen so newest date folder is browsed first)
                int cPos = 0;
                while (true) {
                    int cs = didl.indexOf("<container ", cPos);
                    if (cs < 0) break;
                    int ce = didl.indexOf(">", cs);
                    if (ce < 0) break;
                    String head = didl.substring(cs, ce);
                    String cid = parseAttr(head, "id");
                    if (cid != null && !cid.isEmpty() && !visited.contains(cid)) {
                        containers.add(0, cid);
                    }
                    cPos = ce + 1;
                }

                // Parse <item> photo entries
                int iPos = 0;
                while (out.size() < maxItems) {
                    int is = didl.indexOf("<item ", iPos);
                    if (is < 0) break;
                    int ie = didl.indexOf("</item>", is);
                    if (ie < 0) break;
                    String block = didl.substring(is, ie);
                    iPos = ie + 7;

                    String title = parseXmlTag(block, "dc:title");
                    String bestUrl = null;
                    String thumbUrl = null;
                    int bestRank = -1;
                    long bestPixels = -1L;
                    long bestSize = 0L;
                    int rPos = 0;
                    while (true) {
                        int rs = block.indexOf("<res", rPos);
                        if (rs < 0) break;
                        int reOpen = block.indexOf(">", rs);
                        int reClose = block.indexOf("</res>", reOpen);
                        if (reOpen < 0 || reClose < 0) break;
                        String rHead = block.substring(rs, reOpen);
                        String rUrl = unescapeXml(block.substring(reOpen + 1, reClose).trim());
                        rPos = reClose + 6;
                        if (rUrl.isEmpty() || !rUrl.startsWith("http")) continue;
                        String pInfo = rHead.toUpperCase(Locale.US);
                        String uUp = rUrl.toUpperCase(Locale.US);
                        long sz = 0L;
                        String szStr = parseAttr(rHead, "size");
                        if (szStr != null) {
                            try { sz = Long.parseLong(szStr); } catch (Exception ignored) {}
                        }
                        long px = parseResolutionPixels(parseAttr(rHead, "resolution"));
                        int rank = scoreSonyResRank(pInfo, uUp, sz, px);
                        if (rank <= 1 && thumbUrl == null) {
                            thumbUrl = rUrl;
                        }
                        boolean better = false;
                        if (bestUrl == null) {
                            better = true;
                        } else if (rank >= 2 && bestRank < 2) {
                            better = true;
                        } else if (rank == 5 && bestRank < 5) {
                            better = true;
                        } else if (bestRank == 5 && rank < 5) {
                            better = false;
                        } else if (rank >= 2 && bestRank >= 2) {
                            // Among non-thumbnail candidates, ALWAYS prefer higher pixel resolution, then larger file size, then higher URL/PN tier
                            if (px > 0 && bestPixels > 0 && px != bestPixels) {
                                better = px > bestPixels;
                            } else if (sz > 0 && bestSize > 0 && sz != bestSize) {
                                better = sz > bestSize;
                            } else {
                                better = rank > bestRank || (rank == bestRank && sz > bestSize);
                            }
                        } else {
                            better = rank > bestRank;
                        }
                        if (better) {
                            bestRank = rank;
                            bestPixels = px;
                            bestSize = sz;
                            bestUrl = rUrl;
                        }
                    }
                    if (bestUrl == null || bestRank <= 0) continue;
                    boolean isRaw = bestRank == 5 || bestUrl.toUpperCase(Locale.US).endsWith(".ARW");
                    String name = (title != null && !title.isEmpty()) ? title : ("A6400_" + (out.size() + 1) + (isRaw ? ".ARW" : ".JPG"));
                    String low = name.toLowerCase(Locale.US);
                    if (!low.endsWith(".jpg") && !low.endsWith(".jpeg") && !low.endsWith(".arw")) {
                        name = name + (isRaw ? ".ARW" : ".JPG");
                    }
                    String id = "wifi:" + bestUrl;
                    JSONObject it = new JSONObject();
                    it.put("id", id);
                    it.put("name", name);
                    it.put("source", "wifi");
                    it.put("isRaw", isRaw);
                    it.put("sizeBytes", bestSize);
                    it.put("url", bestUrl);
                    it.put("imported", seen.contains(id));
                    if (includeThumbs && thumbUrl != null) {
                        byte[] tb = httpGetBytes(thumbUrl, 2500);
                        if (tb != null && tb.length > 0 && tb.length < 180_000) {
                            it.put("thumbDataUrl", "data:image/jpeg;base64," + Base64.encodeToString(tb, Base64.NO_WRAP));
                        }
                    }
                    out.add(it);
                }
            }
        }

        private static long parseResolutionPixels(String resAttr) {
            if (resAttr == null || resAttr.isEmpty()) return -1L;
            String low = resAttr.trim().toLowerCase(Locale.US);
            int x = low.indexOf('x');
            if (x <= 0 || x >= low.length() - 1) return -1L;
            try {
                long w = Long.parseLong(low.substring(0, x).trim());
                long h = Long.parseLong(low.substring(x + 1).trim());
                return (w > 0 && h > 0) ? (w * h) : -1L;
            } catch (Exception ignored) {
                return -1L;
            }
        }

        private static int scoreSonyResRank(String pInfo, String uUp, long size, long pixels) {
            if (pInfo.contains("ARW") || uUp.endsWith(".ARW")) return 5;
            if (pInfo.contains("JPEG_TN") || pInfo.contains("SM_TN") || pInfo.contains("THUMB")
                || uUp.contains("/TN_") || uUp.contains("_TN.") || uUp.contains("SIZE=TN")) {
                return 0;
            }
            if (pInfo.contains("JPEG_SM") || pInfo.contains("LRG_TN") || uUp.contains("/SM_")
                || uUp.contains("SIZE=SMALL") || uUp.contains("SIZE=SM")) {
                return 1;
            }
            if (pInfo.contains("JPEG_ORG") || uUp.contains("/ORG_") || uUp.contains("ORG_")
                || uUp.contains("SIZE=ORG") || uUp.contains("SIZE=ORIGINAL") || uUp.contains("ORIGINAL")) {
                return 4;
            }
            if (pixels >= 8_000_000L || size >= 3_000_000L) return 4;
            if (pInfo.contains("JPEG_MED") || uUp.contains("/MED_") || uUp.contains("SIZE=MEDIUM")
                || uUp.contains("SIZE=2M") || uUp.contains("SIZE=SCN") || uUp.contains("POSTVIEW")) {
                return 2;
            }
            if (pInfo.contains("JPEG_LRG") || uUp.contains("/LRG_") || uUp.contains("SIZE=LARGE") || uUp.contains("SIZE=LRG")) {
                // On Sony a6400, LRG_ without big resolution can be 2M (1616x1080)
                return (pixels > 0 && pixels < 3_500_000L) ? 2 : 3;
            }
            if (pInfo.contains("IMAGE/JPEG")) {
                if (pixels > 0 && pixels < 3_500_000L) return 2;
                return 3;
            }
            return 2;
        }

        private static void ensurePostviewImageSize(String camEp, String desiredSize) {
            if (camEp == null || desiredSize == null || desiredSize.isEmpty()) return;
            try {
                JSONObject cur = sonyJsonRpc(camEp, "getPostviewImageSize", new JSONArray());
                if (cur != null && cur.has("result")) {
                    JSONArray r = cur.optJSONArray("result");
                    String curVal = r != null ? r.optString(0, "") : "";
                    if (desiredSize.equalsIgnoreCase(curVal)) return;
                }
                JSONObject setRes = sonyJsonRpc(camEp, "setPostviewImageSize", new JSONArray().put(desiredSize));
                if (setRes == null || setRes.has("error")) {
                    Thread.sleep(300L);
                    sonyJsonRpc(camEp, "setPostviewImageSize", new JSONArray().put(desiredSize));
                }
            } catch (Exception ignored) {}
        }

        private static String parseAttr(String tagHeader, String attr) {
            String needle = attr + "=\\\"";
            int a = tagHeader.indexOf(needle);
            if (a < 0) {
                needle = attr + "='";
                a = tagHeader.indexOf(needle);
                if (a < 0) return null;
                int b = tagHeader.indexOf("'", a + needle.length());
                return b > a ? tagHeader.substring(a + needle.length(), b) : null;
            }
            int b = tagHeader.indexOf("\\\"", a + needle.length());
            return b > a ? tagHeader.substring(a + needle.length(), b) : null;
        }

        private static JSONObject sonyJsonRpc(String endpoint, String method, JSONArray params) {
            HttpURLConnection conn = null;
            try {
                JSONObject req = new JSONObject();
                req.put("method", method);
                req.put("params", params != null ? params : new JSONArray());
                req.put("id", 1);
                req.put("version", "1.0");
                byte[] body = req.toString().getBytes(StandardCharsets.UTF_8);
                conn = openWifiHttp(endpoint);
                conn.setRequestMethod("POST");
                conn.setDoOutput(true);
                conn.setConnectTimeout(2000);
                conn.setReadTimeout(method.equals("getEvent") ? 5000 : 4000);
                conn.setRequestProperty("Content-Type", "application/json");
                OutputStream os = conn.getOutputStream();
                os.write(body);
                os.close();
                if (conn.getResponseCode() != 200) return null;
                byte[] resp = readAllBytes(conn.getInputStream());
                return new JSONObject(new String(resp, StandardCharsets.UTF_8));
            } catch (Exception e) {
                return null;
            } finally {
                if (conn != null) conn.disconnect();
            }
        }

        private static byte[] httpGetBytes(String urlStr, int timeoutMs) {
            HttpURLConnection conn = null;
            try {
                conn = openWifiHttp(urlStr);
                conn.setConnectTimeout(Math.min(3500, timeoutMs));
                conn.setReadTimeout(timeoutMs);
                if (conn.getResponseCode() != 200) return null;
                return readAllBytes(conn.getInputStream());
            } catch (Exception e) {
                return null;
            } finally {
                if (conn != null) conn.disconnect();
            }
        }

        private static byte[] readAllBytes(File f) throws Exception {
            FileInputStream fis = new FileInputStream(f);
            try { return readAllBytes(fis); } finally { fis.close(); }
        }

        private static byte[] readAllBytes(InputStream is) throws Exception {
            ByteArrayOutputStream baos = new ByteArrayOutputStream(8192);
            byte[] buf = new byte[16384];
            int n;
            while ((n = is.read(buf)) >= 0) {
                if (n > 0) baos.write(buf, 0, n);
            }
            return baos.toByteArray();
        }

        // ---------------- Service lifecycle ----------------
        @Override
        public void onCreate() {
            super.onCreate();
            instance = this;
            appCtx = getApplicationContext();
            nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
            ensureChannel();
            IntentFilter f = new IntentFilter();
            f.addAction(UsbManager.ACTION_USB_DEVICE_DETACHED);
            f.addAction(ACTION_USB_PERM);
            if (Build.VERSION.SDK_INT >= 33) {
                registerReceiver(usbReceiver, f, Context.RECEIVER_NOT_EXPORTED);
            } else {
                registerReceiver(usbReceiver, f);
            }
        }

        private void ensureChannel() {
            if (Build.VERSION.SDK_INT >= 26 && nm != null) {
                NotificationChannel ch = new NotificationChannel(CHANNEL_ID, "Sony a6400 Sync", NotificationManager.IMPORTANCE_LOW);
                ch.setDescription("Keeps FilmSim Pocket connected to your Sony a6400 in the background.");
                ch.setShowBadge(false);
                ch.setSound(null, null);
                nm.createNotificationChannel(ch);
            }
        }

        private void acquireLocks() {
            try {
                if (wakeLock == null) {
                    PowerManager pm = (PowerManager) getSystemService(POWER_SERVICE);
                    if (pm != null) {
                        wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "FilmSimPocket:SonySync");
                        wakeLock.setReferenceCounted(false);
                    }
                }
                if (wakeLock != null && !wakeLock.isHeld()) wakeLock.acquire(4L * 60L * 60L * 1000L);
            } catch (Exception ignored) {}
            try {
                if (wifiLock == null) {
                    WifiManager wm = (WifiManager) getApplicationContext().getSystemService(WIFI_SERVICE);
                    if (wm != null) {
                        wifiLock = wm.createWifiLock(WifiManager.WIFI_MODE_FULL_HIGH_PERF, "FilmSimPocket:SonyWifi");
                        wifiLock.setReferenceCounted(false);
                    }
                }
                if (wifiLock != null && !wifiLock.isHeld()) wifiLock.acquire();
            } catch (Exception ignored) {}
        }

        private void releaseLocks() {
            try { if (wakeLock != null && wakeLock.isHeld()) wakeLock.release(); } catch (Exception ignored) {}
            try { if (wifiLock != null && wifiLock.isHeld()) wifiLock.release(); } catch (Exception ignored) {}
        }

        private Notification buildNotification(String text) {
            Intent openApp = new Intent(this, MainActivity.class);
            openApp.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
            int pFlags = Build.VERSION.SDK_INT >= 23
                ? (PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE)
                : PendingIntent.FLAG_UPDATE_CURRENT;
            PendingIntent pi = PendingIntent.getActivity(this, 10, openApp, pFlags);
            Notification.Builder b = Build.VERSION.SDK_INT >= 26
                ? new Notification.Builder(this, CHANNEL_ID)
                : new Notification.Builder(this);
            b.setContentTitle(connected ? ("Sony Sync · " + (cameraName.isEmpty() ? "Connected" : cameraName)) : "Sony a6400 Sync")
                .setContentText(text != null && !text.isEmpty() ? text : "Listening for camera photos…")
                .setSmallIcon(android.R.drawable.ic_menu_camera)
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .setContentIntent(pi);
            if (Build.VERSION.SDK_INT >= 31) {
                b.setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE);
            }
            return b.build();
        }

        private void updateNotification(String text) {
            try {
                if (nm != null) nm.notify(NOTIF_ID, buildNotification(text));
            } catch (Exception ignored) {}
        }

        private void enterForeground(String text) {
            Notification n = buildNotification(text);
            try {
                if (Build.VERSION.SDK_INT >= 29) {
                    int fgsType = ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC;
                    if (Build.VERSION.SDK_INT >= 34) {
                        fgsType |= ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE;
                    }
                    startForeground(NOTIF_ID, n, fgsType);
                } else {
                    startForeground(NOTIF_ID, n);
                }
            } catch (Exception e) {
                try { startForeground(NOTIF_ID, n); } catch (Exception ignored) {}
            }
        }

        @Override
        public int onStartCommand(Intent intent, int flags, int startId) {
            String action = intent != null ? intent.getAction() : ACTION_START;
            if (ACTION_STOP.equals(action)) {
                stopFlag.set(true);
                stopLiveViewLoop();
                closePtp();
                serviceRunning = false;
                connected = false;
                activeLink = "none";
                cameraName = "";
                releaseLocks();
                emitStatus(this, "Service stopped");
                try {
                    if (Build.VERSION.SDK_INT >= 24) stopForeground(STOP_FOREGROUND_REMOVE);
                    else stopForeground(true);
                } catch (Exception ignored) {}
                stopSelf();
                return START_NOT_STICKY;
            }
            if (intent != null && intent.hasExtra(EXTRA_CONFIG)) {
                saveConfigJson(this, intent.getStringExtra(EXTRA_CONFIG));
            }
            if (ACTION_IMPORT_ITEMS.equals(action)) {
                enterForeground("Importing selected photos…");
                acquireLocks();
                final String src = intent != null ? intent.getStringExtra(EXTRA_SOURCE) : "auto";
                final String itemsJson = intent != null ? intent.getStringExtra(EXTRA_ITEMS) : "[]";
                actionExec.execute(new Runnable() {
                    @Override
                    public void run() {
                        runBatchImport(src, itemsJson);
                        if (!serviceRunning) {
                            releaseLocks();
                            try {
                                if (Build.VERSION.SDK_INT >= 24) stopForeground(STOP_FOREGROUND_REMOVE);
                                else stopForeground(true);
                            } catch (Exception ignored) {}
                            stopSelf();
                        }
                    }
                });
                return START_STICKY;
            }
            if (ACTION_UPDATE_CONFIG.equals(action)) {
                if (serviceRunning) emitStatus(this, null);
                return START_STICKY;
            }
            serviceRunning = true;
            stopFlag.set(false);
            acquireLocks();
            enterForeground("Waiting for Sony a6400 (Wi-Fi / USB)…");
            emitStatus(this, "Waiting for Sony a6400 (Wi-Fi / USB)…");
            startWorkerIfNeeded();
            return START_STICKY;
        }

        private void startWorkerIfNeeded() {
            if (workerThread != null && workerThread.isAlive()) return;
            workerThread = new Thread(new Runnable() {
                @Override
                public void run() {
                    runWatchLoop();
                }
            }, "SonyImportWatcher");
            workerThread.start();
        }

        private void runWatchLoop() {
            long lastMtpPoll = 0L;
            long lastSdPoll = 0L;
            long lastWifiListPoll = 0L;
            while (!stopFlag.get()) {
                try {
                    JSONObject cfg = loadConfig(this);
                    String mode = cfg.optString("mode", "auto");
                    String pref = cfg.optString("format", "raw+jpg");

                    // 1. Check wired Sony USB camera first (supports TRUE .ARW RAW + live shutter pull!)
                    if ("auto".equals(mode) || "usb".equals(mode)) {
                        UsbDevice usbDev = findSonyUsbDevice(this);
                        if (usbDev != null) {
                            if (tryHandleUsbPtpAndPoll(usbDev, pref)) {
                                Thread.sleep(260L);
                                continue;
                            }
                            long now = System.currentTimeMillis();
                            if (now - lastMtpPoll > 1800L) {
                                lastMtpPoll = now;
                                pollUsbMtpNewFiles(usbDev, pref);
                            }
                            Thread.sleep(450L);
                            continue;
                        } else {
                            closePtp();
                        }
                    }

                    // 2. Check Wi-Fi Sony a6400 (Ctrl w/ Smartphone + Send to Smartphone UPnP)
                    if ("auto".equals(mode) || "wifi".equals(mode)) {
                        if (discoverWifiCamera(this)) {
                            boolean justConnected = !"wifi".equals(activeLink) || !connected;
                            if (justConnected) {
                                connected = true;
                                activeLink = "wifi";
                                cameraName = "Sony a6400 (" + wifiModeLabel + ")";
                                if (wifiCameraEndpoint != null) {
                                    String pSize = cfg.optString("wifiPostviewSize", "Original");
                                    sonyJsonRpc(wifiCameraEndpoint, "startRecMode", new JSONArray());
                                    Thread.sleep(300L);
                                    ensurePostviewImageSize(wifiCameraEndpoint, pSize);
                                }
                                emitStatus(this, "Listening via " + wifiModeLabel + "…");
                                lastWifiListPoll = 0L;
                            }
                            long now = System.currentTimeMillis();
                            if (now - lastWifiListPoll > 2500L && (wifiAvEndpoint != null || wifiContentDirUrl != null)) {
                                lastWifiListPoll = now;
                                pollWifiNewContentOnce();
                            }
                            if (wifiCameraEndpoint != null) {
                                // Short-poll getEvent (5s max) so content polling stays responsive
                                pollWifiEventOnce();
                            } else {
                                Thread.sleep(1000L);
                            }
                            continue;
                        }
                    }

                    // 3. Check SD card reader SAF folder watcher
                    if (("auto".equals(mode) || "sd".equals(mode)) && !getSdTreeUri(this).isEmpty()) {
                        long now = System.currentTimeMillis();
                        if (now - lastSdPoll > 2500L) {
                            lastSdPoll = now;
                            if (!"sd".equals(activeLink) || !connected) {
                                connected = true;
                                activeLink = "sd";
                                cameraName = "SD Card Reader";
                                emitStatus(this, "Watching SD folder for new photos…");
                            }
                            pollSdTreeNewFiles(pref);
                        }
                        Thread.sleep(600L);
                        continue;
                    }

                    if (connected) {
                        connected = false;
                        activeLink = "none";
                        cameraName = "";
                        emitStatus(this, (lastWifiError != null && !lastWifiError.isEmpty()) ? lastWifiError : "Waiting for Sony a6400 (Wi-Fi / USB)…");
                    }
                    Thread.sleep(1500L);
                } catch (InterruptedException ie) {
                    break;
                } catch (Exception e) {
                    try { Thread.sleep(1200L); } catch (InterruptedException ignored) { break; }
                }
            }
        }

        private void collectTakePictureUrls(Object node, List<String> out) {
            if (node == null) return;
            if (node instanceof JSONObject) {
                JSONObject obj = (JSONObject) node;
                JSONArray tp = obj.optJSONArray("takePictureUrl");
                if (tp != null) {
                    for (int i = 0; i < tp.length(); i++) {
                        String u = tp.optString(i, "");
                        if (!u.isEmpty() && !out.contains(u)) out.add(u);
                    }
                }
                JSONArray names = obj.names();
                if (names != null) {
                    for (int i = 0; i < names.length(); i++) {
                        String k = names.optString(i, "");
                        if ("takePictureUrl".equals(k)) continue;
                        collectTakePictureUrls(obj.opt(k), out);
                    }
                }
            } else if (node instanceof JSONArray) {
                JSONArray arr = (JSONArray) node;
                for (int i = 0; i < arr.length(); i++) {
                    collectTakePictureUrls(arr.opt(i), out);
                }
            }
        }

        private String findReportedPostviewSize(Object node) {
            if (node == null) return null;
            if (node instanceof JSONObject) {
                JSONObject obj = (JSONObject) node;
                if ("postviewImageSize".equals(obj.optString("type", ""))) {
                    String cur = obj.optString("currentPostviewImageSize", "");
                    if (!cur.isEmpty()) return cur;
                }
                JSONArray names = obj.names();
                if (names != null) {
                    for (int i = 0; i < names.length(); i++) {
                        String found = findReportedPostviewSize(obj.opt(names.optString(i, "")));
                        if (found != null) return found;
                    }
                }
            } else if (node instanceof JSONArray) {
                JSONArray arr = (JSONArray) node;
                for (int i = 0; i < arr.length(); i++) {
                    String found = findReportedPostviewSize(arr.opt(i));
                    if (found != null) return found;
                }
            }
            return null;
        }

        private void pollWifiEventOnce() {
            if (wifiCameraEndpoint == null) return;
            JSONObject ev = sonyJsonRpc(wifiCameraEndpoint, "getEvent", new JSONArray().put(true));
            if (ev == null || !ev.has("result")) return;
            JSONArray evRes = ev.optJSONArray("result");
            // Keep postviewImageSize locked to user choice (e.g. Original) if camera reset it to 2M
            String desired = loadConfig(this).optString("wifiPostviewSize", "Original");
            String reported = findReportedPostviewSize(evRes);
            if (reported != null && !desired.equalsIgnoreCase(reported)) {
                ensurePostviewImageSize(wifiCameraEndpoint, desired);
            }
            List<String> urls = new ArrayList<>();
            collectTakePictureUrls(evRes, urls);
            if (urls.isEmpty()) return;
            Set<String> seen = loadSeenIds(this);
            for (String url : urls) {
                if (url.isEmpty() || seen.contains("wifi:" + url)) continue;
                byte[] jpg = httpGetBytes(url, 45000);
                if (jpg != null && jpg.length > 0) {
                    queueSpoolBytes(this, "A6400_" + System.currentTimeMillis() + ".JPG", "image/jpeg", "wifi", jpg, "wifi:" + url);
                }
            }
        }

        private void pollWifiNewContentOnce() {
            try {
                List<JSONObject> items = fetchWifiMediaList(this, 8, false);
                if (items.isEmpty()) return;
                Set<String> seen = loadSeenIds(this);
                for (JSONObject it : items) {
                    String key = it.optString("id", "");
                    String url = it.optString("url", "");
                    String name = it.optString("name", "A6400_" + System.currentTimeMillis() + ".JPG");
                    boolean isRaw = it.optBoolean("isRaw", false);
                    if (url.isEmpty() || key.isEmpty() || seen.contains(key)) continue;
                    byte[] data = httpGetBytes(url, 45000);
                    if (data != null && data.length > 0) {
                        queueSpoolBytes(this, name, isRaw ? "image/x-sony-arw" : "image/jpeg", "wifi", data, key);
                    }
                }
            } catch (Exception e) {
                lastWifiError = "Pull error: " + e.getMessage();
            }
        }

        // ---------------- Sony USB PC Remote PTP Tether (TRUE .ARW RAW in RAM!) ----------------
        private boolean ensureUsbPerm(UsbManager um, UsbDevice dev) {
            if (um.hasPermission(dev)) return true;
            if (!usbPermRequested) {
                usbPermRequested = true;
                try {
                    int pFlags = Build.VERSION.SDK_INT >= 31
                        ? (PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_MUTABLE)
                        : PendingIntent.FLAG_UPDATE_CURRENT;
                    PendingIntent pi = PendingIntent.getBroadcast(this, 0, new Intent(ACTION_USB_PERM), pFlags);
                    um.requestPermission(dev, pi);
                    emitStatus(this, "Approve USB permission for Sony a6400");
                } catch (Exception ignored) {}
            }
            return false;
        }

        private void closePtp() {
            synchronized (usbLock) {
                ptpSessionOpen = 0;
                if (ptpConn != null) {
                    try {
                        if (ptpIface != null) ptpConn.releaseInterface(ptpIface);
                    } catch (Exception ignored) {}
                    try { ptpConn.close(); } catch (Exception ignored) {}
                }
                ptpConn = null;
                ptpIface = null;
                ptpIn = null;
                ptpOut = null;
            }
        }

        private boolean openSonyPtpSession(UsbDevice dev) {
            synchronized (usbLock) {
                if (ptpConn != null && ptpSessionOpen == 2) return true;
                closePtp();
                UsbManager um = (UsbManager) getSystemService(Context.USB_SERVICE);
                if (um == null || !ensureUsbPerm(um, dev)) return false;
                UsbInterface imgIface = null;
                UsbEndpoint inEp = null, outEp = null;
                for (int i = 0; i < dev.getInterfaceCount(); i++) {
                    UsbInterface iface = dev.getInterface(i);
                    if (iface.getInterfaceClass() == UsbConstants.USB_CLASS_STILL_IMAGE) {
                        UsbEndpoint ci = null, co = null;
                        for (int e = 0; e < iface.getEndpointCount(); e++) {
                            UsbEndpoint ep = iface.getEndpoint(e);
                            if (ep.getType() == UsbConstants.USB_ENDPOINT_XFER_BULK) {
                                if (ep.getDirection() == UsbConstants.USB_DIR_IN) ci = ep;
                                else co = ep;
                            }
                        }
                        if (ci != null && co != null) {
                            imgIface = iface;
                            inEp = ci;
                            outEp = co;
                            break;
                        }
                    }
                }
                if (imgIface == null) return false;
                UsbDeviceConnection conn = um.openDevice(dev);
                if (conn == null) return false;
                if (!conn.claimInterface(imgIface, true)) {
                    conn.close();
                    return false;
                }
                ptpConn = conn;
                ptpIface = imgIface;
                ptpIn = inEp;
                ptpOut = outEp;
                ptpTxId.set(1);

                // OpenSession(1)
                ptpCommand(0x1002, new int[]{ 1 });
                // Sony PC Remote SDIO_Connect phases 1 -> 2 -> 3
                int r1 = ptpCommand(0x9201, new int[]{ 1, 0, 0 });
                int r2 = ptpCommand(0x9201, new int[]{ 2, 0, 0 });
                if (r1 != 0x2001 && r2 != 0x2001) {
                    // Camera is in MTP mode, not PC Remote
                    closePtp();
                    return false;
                }
                ptpCommand(0x9202, new int[]{ 0x00C8 }); // SDIO_GetExtDeviceInfo
                ptpCommand(0x9201, new int[]{ 3, 0, 0 });
                ptpSessionOpen = 2;
                connected = true;
                activeLink = "usb-ptp";
                cameraName = "Sony a6400 (USB PC Remote)";
                emitStatus(this, "USB PC Remote ready — snap shutter for instant RAW/JPG");
                return true;
            }
        }

        private int ptpCommand(int opCode, int[] params) {
            return ptpCommandWithData(opCode, params, null, null);
        }

        private int ptpCommandWithData(int opCode, int[] params, byte[] outData, ByteArrayOutputStream inData) {
            synchronized (usbLock) {
                if (ptpConn == null || ptpIn == null || ptpOut == null) return -1;
                int tx = ptpTxId.getAndIncrement();
                int pLen = params != null ? params.length : 0;
                ByteBuffer cmd = ByteBuffer.allocate(12 + pLen * 4).order(ByteOrder.LITTLE_ENDIAN);
                cmd.putInt(12 + pLen * 4);
                cmd.putShort((short) 1); // Command container
                cmd.putShort((short) opCode);
                cmd.putInt(tx);
                for (int i = 0; i < pLen; i++) cmd.putInt(params[i]);
                byte[] cb = cmd.array();
                if (ptpConn.bulkTransfer(ptpOut, cb, cb.length, 3000) < 0) return -1;

                if (outData != null) {
                    ByteBuffer db = ByteBuffer.allocate(12 + outData.length).order(ByteOrder.LITTLE_ENDIAN);
                    db.putInt(12 + outData.length);
                    db.putShort((short) 2); // Data container
                    db.putShort((short) opCode);
                    db.putInt(tx);
                    db.put(outData);
                    byte[] dBytes = db.array();
                    if (ptpConn.bulkTransfer(ptpOut, dBytes, dBytes.length, 4000) < 0) return -1;
                }

                byte[] buf = new byte[16384];
                while (true) {
                    int n = ptpConn.bulkTransfer(ptpIn, buf, buf.length, 4500);
                    if (n < 12) return -1;
                    ByteBuffer hdr = ByteBuffer.wrap(buf, 0, 12).order(ByteOrder.LITTLE_ENDIAN);
                    int totalLen = hdr.getInt();
                    int type = hdr.getShort() & 0xFFFF;
                    int code = hdr.getShort() & 0xFFFF;
                    if (type == 2) {
                        if (inData != null && n > 12) inData.write(buf, 12, n - 12);
                        int received = n;
                        while (received < totalLen) {
                            int r = ptpConn.bulkTransfer(ptpIn, buf, buf.length, 6000);
                            if (r <= 0) break;
                            if (inData != null) inData.write(buf, 0, r);
                            received += r;
                        }
                    } else if (type == 3) {
                        return code;
                    } else {
                        return -1;
                    }
                }
            }
        }

        private boolean streamPtpObjectToSpool(int handle, String filename, String mime, String pref) {
            if (!matchesFormat(filename, pref)) return false;
            synchronized (usbLock) {
                if (ptpConn == null || ptpIn == null || ptpOut == null) return false;
                int tx = ptpTxId.getAndIncrement();
                ByteBuffer cmd = ByteBuffer.allocate(16).order(ByteOrder.LITTLE_ENDIAN);
                cmd.putInt(16).putShort((short) 1).putShort((short) 0x1009).putInt(tx).putInt(handle);
                if (ptpConn.bulkTransfer(ptpOut, cmd.array(), 16, 4000) < 0) return false;

                File dir = getSpoolDir(this);
                String id = "sony_" + System.currentTimeMillis() + "_" + Math.abs(filename.hashCode() % 10000);
                File tmp = new File(dir, id + ".tmp");
                File bin = new File(dir, id + ".bin");
                File meta = new File(dir, id + ".meta.json");
                FileOutputStream fos = null;
                try {
                    fos = new FileOutputStream(tmp);
                    byte[] buf = new byte[32768];
                    long written = 0L;
                    boolean gotResp = false;
                    while (!gotResp) {
                        int n = ptpConn.bulkTransfer(ptpIn, buf, buf.length, 15000);
                        if (n < 12) break;
                        ByteBuffer hdr = ByteBuffer.wrap(buf, 0, 12).order(ByteOrder.LITTLE_ENDIAN);
                        int totalLen = hdr.getInt();
                        int type = hdr.getShort() & 0xFFFF;
                        if (type == 2) {
                            if (n > 12) {
                                fos.write(buf, 12, n - 12);
                                written += (n - 12);
                            }
                            long received = n;
                            while (received < totalLen) {
                                int r = ptpConn.bulkTransfer(ptpIn, buf, buf.length, 15000);
                                if (r <= 0) break;
                                fos.write(buf, 0, r);
                                written += r;
                                received += r;
                            }
                        } else if (type == 3) {
                            gotResp = true;
                        }
                    }
                    fos.flush();
                    fos.close();
                    fos = null;
                    if (written > 1024 && tmp.renameTo(bin)) {
                        finalizeSpoolMeta(this, id, filename, mime, "usb-ptp", written, meta, "");
                        return true;
                    }
                    tmp.delete();
                } catch (Exception e) {
                    try { tmp.delete(); } catch (Exception ignored) {}
                } finally {
                    if (fos != null) try { fos.close(); } catch (Exception ignored) {}
                }
            }
            return false;
        }

        private boolean tryHandleUsbPtpAndPoll(UsbDevice dev, String pref) {
            if (!openSonyPtpSession(dev)) return false;
            ByteArrayOutputStream props = new ByteArrayOutputStream(8192);
            int rc = ptpCommandWithData(0x9209, null, null, props);
            if (rc != 0x2001) {
                closePtp();
                return false;
            }
            byte[] pd = props.toByteArray();
            if (isSonyObjectInRamReady(pd)) {
                ByteArrayOutputStream oi = new ByteArrayOutputStream(512);
                if (ptpCommandWithData(0x1008, new int[]{ 0xFFFFC001 }, null, oi) == 0x2001) {
                    byte[] ob = oi.toByteArray();
                    int fmt = ob.length >= 6 ? ((ob[4] & 0xFF) | ((ob[5] & 0xFF) << 8)) : 0x3801;
                    boolean isRaw = (fmt == 0xB101 || fmt == 0xB102);
                    String ext = isRaw ? ".ARW" : ".JPG";
                    String fname = "A6400_" + System.currentTimeMillis() + ext;
                    streamPtpObjectToSpool(0xFFFFC001, fname, isRaw ? "image/x-sony-arw" : "image/jpeg", pref);
                }
            }
            return true;
        }

        private static boolean isSonyObjectInRamReady(byte[] data) {
            // Scans Sony SDIO_GetAllExtDevicePropInfo for property code 0xD215 (ObjectInRam) >= 0x8000
            if (data == null || data.length < 16) return false;
            for (int i = 0; i + 10 < data.length; i++) {
                if ((data[i] & 0xFF) == 0x15 && (data[i + 1] & 0xFF) == 0xD2) {
                    int val = (data[i + 6] & 0xFF) | ((data[i + 7] & 0xFF) << 8);
                    if (val >= 0x8000 && val < 0xFFFF) return true;
                    int val2 = (data[i + 5] & 0xFF) | ((data[i + 6] & 0xFF) << 8);
                    if (val2 >= 0x8000 && val2 < 0xFFFF) return true;
                }
            }
            return false;
        }

        private void triggerPtpShutter() {
            synchronized (usbLock) {
                if (ptpSessionOpen != 2) return;
                ByteBuffer halfDown = ByteBuffer.allocate(2).order(ByteOrder.LITTLE_ENDIAN).putShort((short) 2);
                ByteBuffer fullDown = ByteBuffer.allocate(2).order(ByteOrder.LITTLE_ENDIAN).putShort((short) 2);
                ByteBuffer up = ByteBuffer.allocate(2).order(ByteOrder.LITTLE_ENDIAN).putShort((short) 1);
                ptpCommandWithData(0x9207, new int[]{ 0xD2C1 }, halfDown.array(), null);
                try { Thread.sleep(160L); } catch (InterruptedException ignored) {}
                ptpCommandWithData(0x9207, new int[]{ 0xD2C2 }, fullDown.array(), null);
                try { Thread.sleep(120L); } catch (InterruptedException ignored) {}
                ptpCommandWithData(0x9207, new int[]{ 0xD2C2 }, up.array(), null);
                ptpCommandWithData(0x9207, new int[]{ 0xD2C1 }, up.array(), null);
            }
        }

        // ---------------- Wired USB MTP watcher ----------------
        private void pollUsbMtpNewFiles(UsbDevice dev, String pref) {
            UsbManager um = (UsbManager) getSystemService(Context.USB_SERVICE);
            if (um == null || !ensureUsbPerm(um, dev)) return;
            MtpDevice mtp = new MtpDevice(dev);
            UsbDeviceConnection conn = um.openDevice(dev);
            if (conn == null || !mtp.open(conn)) {
                if (conn != null) conn.close();
                return;
            }
            try {
                if (!"usb-mtp".equals(activeLink) || !connected) {
                    connected = true;
                    activeLink = "usb-mtp";
                    cameraName = "Sony a6400 (USB MTP)";
                    emitStatus(this, "USB MTP connected — watching for new RAW/JPG");
                }
                int[] storages = mtp.getStorageIds();
                if (storages == null) return;
                Set<String> seen = loadSeenIds(this);
                boolean firstScan = seen.isEmpty();
                for (int sid : storages) {
                    int[] handles = mtp.getObjectHandles(sid, 0, 0);
                    if (handles == null) continue;
                    int start = Math.max(0, handles.length - 12);
                    for (int i = start; i < handles.length; i++) {
                        int h = handles[i];
                        MtpObjectInfo info = mtp.getObjectInfo(h);
                        if (info == null || info.getName() == null) continue;
                        String name = info.getName();
                        if (!matchesFormat(name, pref)) continue;
                        String key = "usb:" + name + ":" + info.getCompressedSizeLong();
                        if (seen.contains(key)) continue;
                        if (firstScan && i < handles.length - 1) {
                            markSeenId(this, key);
                            continue;
                        }
                        importMtpHandle(mtp, h, name, key);
                    }
                }
            } catch (Exception ignored) {
            } finally {
                try { mtp.close(); } catch (Exception ignored) {}
            }
        }

        private void importMtpHandle(MtpDevice mtp, int handle, String name, String dedupKey) {
            File dir = getSpoolDir(this);
            String id = "sony_" + System.currentTimeMillis() + "_" + Math.abs(name.hashCode() % 10000);
            File bin = new File(dir, id + ".bin");
            File meta = new File(dir, id + ".meta.json");
            if (mtp.importFile(handle, bin.getAbsolutePath()) && bin.exists() && bin.length() > 0) {
                try {
                    finalizeSpoolMeta(this, id, name, guessMime(name), "usb-mtp", bin.length(), meta, dedupKey);
                } catch (Exception ignored) {}
            } else {
                try { bin.delete(); } catch (Exception ignored) {}
            }
        }

        private void pollSdTreeNewFiles(String pref) {
            String uriStr = getSdTreeUri(this);
            if (uriStr == null || uriStr.isEmpty()) return;
            Uri tree = Uri.parse(uriStr);
            Set<String> seen = loadSeenIds(this);
            List<JSONObject> found = new ArrayList<>();
            collectSdDocs(getContentResolver(), tree, DocumentsContract.getTreeDocumentId(tree), pref, seen, found, 0);
            int imported = 0;
            for (JSONObject it : found) {
                if (it.optBoolean("imported", false)) continue;
                if (imported >= 5) break;
                String u = it.optString("url", "");
                String name = it.optString("name", "IMG.JPG");
                long sz = it.optLong("sizeBytes", 0);
                if (importSdUri(u, name, "sd:" + name + ":" + sz)) imported++;
            }
        }

        private boolean importSdUri(String uriStr, String name, String dedupKey) {
            InputStream is = null;
            FileOutputStream fos = null;
            File dir = getSpoolDir(this);
            String id = "sony_" + System.currentTimeMillis() + "_" + Math.abs(name.hashCode() % 10000);
            File tmp = new File(dir, id + ".tmp");
            File bin = new File(dir, id + ".bin");
            File meta = new File(dir, id + ".meta.json");
            try {
                is = getContentResolver().openInputStream(Uri.parse(uriStr));
                if (is == null) return false;
                fos = new FileOutputStream(tmp);
                byte[] buf = new byte[32768];
                long total = 0L;
                int n;
                while ((n = is.read(buf)) >= 0) {
                    if (n > 0) { fos.write(buf, 0, n); total += n; }
                }
                fos.flush();
                fos.close();
                fos = null;
                if (total > 0 && tmp.renameTo(bin)) {
                    finalizeSpoolMeta(this, id, name, guessMime(name), "sd", total, meta, dedupKey);
                    return true;
                }
            } catch (Exception ignored) {
            } finally {
                if (is != null) try { is.close(); } catch (Exception ignored) {}
                if (fos != null) try { fos.close(); } catch (Exception ignored) {}
                if (tmp.exists()) try { tmp.delete(); } catch (Exception ignored) {}
            }
            return false;
        }

        private void runBatchImport(String source, String itemsJson) {
            try {
                JSONArray arr = new JSONArray(itemsJson);
                int total = arr.length();
                if (total == 0) return;
                MtpDevice mtp = null;
                UsbDeviceConnection conn = null;
                if ("usb".equals(source)) {
                    UsbManager um = (UsbManager) getSystemService(Context.USB_SERVICE);
                    UsbDevice dev = findSonyUsbDevice(this);
                    if (um != null && dev != null && um.hasPermission(dev)) {
                        conn = um.openDevice(dev);
                        if (conn != null) {
                            mtp = new MtpDevice(dev);
                            if (!mtp.open(conn)) { mtp = null; conn.close(); conn = null; }
                        }
                    }
                }
                try {
                    for (int i = 0; i < total; i++) {
                        JSONObject it = arr.optJSONObject(i);
                        if (it == null) continue;
                        String name = it.optString("name", "A6400_" + i + ".JPG");
                        emitStatus(this, "Importing " + (i + 1) + "/" + total + ": " + name);
                        if ("wifi".equals(source)) {
                            String url = it.optString("url", "");
                            String id = it.optString("id", "wifi:" + url);
                            boolean isRaw = it.optBoolean("isRaw", false);
                            byte[] data = httpGetBytes(url, 45000);
                            if (data != null && data.length > 0) queueSpoolBytes(this, name, isRaw ? "image/x-sony-arw" : "image/jpeg", "wifi", data, id);
                        } else if ("sd".equals(source)) {
                            String url = it.optString("url", "");
                            long sz = it.optLong("sizeBytes", 0);
                            importSdUri(url, name, "sd:" + name + ":" + sz);
                        } else if ("usb".equals(source) && mtp != null) {
                            int handle = Integer.parseInt(it.optString("id", "0"));
                            long sz = it.optLong("sizeBytes", 0);
                            importMtpHandle(mtp, handle, name, "usb:" + name + ":" + sz);
                        }
                    }
                    emitStatus(this, "Imported " + total + " photo" + (total == 1 ? "" : "s"));
                } finally {
                    if (mtp != null) try { mtp.close(); } catch (Exception ignored) {}
                }
            } catch (Exception e) {
                emitStatus(this, "Import error: " + e.getMessage());
            }
        }

        // ---------------- Sony LiveView MJPEG stream parser ----------------
        private void startLiveViewLoop() {
            if (liveViewThread != null && liveViewThread.isAlive()) return;
            liveViewStop.set(false);
            liveViewThread = new Thread(new Runnable() {
                @Override
                public void run() {
                    if (wifiCameraEndpoint == null && !discoverWifiCamera(SonyImportService.this)) return;
                    sonyJsonRpc(wifiCameraEndpoint, "startRecMode", new JSONArray());
                    JSONObject res = sonyJsonRpc(wifiCameraEndpoint, "startLiveview", new JSONArray());
                    if (res == null || !res.has("result")) return;
                    JSONArray lvArr = res.optJSONArray("result");
                    String lvUrl = lvArr != null ? lvArr.optString(0, "") : "";
                    if (lvUrl.isEmpty()) return;
                    wifiLiveViewUrl = lvUrl;
                    HttpURLConnection conn = null;
                    BufferedInputStream bis = null;
                    try {
                        conn = openWifiHttp(lvUrl);
                        conn.setConnectTimeout(4000);
                        conn.setReadTimeout(5000);
                        bis = new BufferedInputStream(conn.getInputStream(), 65536);
                        byte[] common = new byte[8];
                        byte[] payload = new byte[128];
                        long lastEmit = 0L;
                        while (!liveViewStop.get()) {
                            if (!readFully(bis, common, 8)) break;
                            if ((common[0] & 0xFF) != 0xFF) continue;
                            int pType = common[1] & 0xFF;
                            if (!readFully(bis, payload, 128)) break;
                            int jpgLen = ((payload[4] & 0xFF) << 16) | ((payload[5] & 0xFF) << 8) | (payload[6] & 0xFF);
                            int padLen = payload[7] & 0xFF;
                            if (jpgLen <= 0 || jpgLen > 2_000_000) continue;
                            byte[] jpg = new byte[jpgLen];
                            if (!readFully(bis, jpg, jpgLen)) break;
                            if (padLen > 0) skipFully(bis, padLen);
                            if (pType == 0x01) {
                                long now = System.currentTimeMillis();
                                if (now - lastEmit >= 75L) { // ~13fps smooth without saturating WebView
                                    lastEmit = now;
                                    Listener l = listener;
                                    if (l != null) l.onLiveViewFrame(Base64.encodeToString(jpg, Base64.NO_WRAP));
                                }
                            }
                        }
                    } catch (Exception ignored) {
                    } finally {
                        liveViewActive = false;
                        if (bis != null) try { bis.close(); } catch (Exception ignored) {}
                        if (conn != null) conn.disconnect();
                    }
                }
            }, "SonyLiveView");
            liveViewThread.start();
        }

        private void stopLiveViewLoop() {
            liveViewStop.set(true);
            liveViewActive = false;
        }

        private static boolean readFully(InputStream is, byte[] buf, int len) throws Exception {
            int off = 0;
            while (off < len) {
                int n = is.read(buf, off, len - off);
                if (n < 0) return false;
                off += n;
            }
            return true;
        }

        private static void skipFully(InputStream is, int len) throws Exception {
            int left = len;
            while (left > 0) {
                long s = is.skip(left);
                if (s <= 0) {
                    if (is.read() < 0) break;
                    left--;
                } else {
                    left -= (int) s;
                }
            }
        }

        @Override
        public void onDestroy() {
            stopFlag.set(true);
            stopLiveViewLoop();
            closePtp();
            serviceRunning = false;
            releaseLocks();
            try { unregisterReceiver(usbReceiver); } catch (Exception ignored) {}
            if (instance == this) instance = null;
            super.onDestroy();
        }

        @Override
        public IBinder onBind(Intent intent) {
            return null;
        }
    }
""")
with open(sony_service_path, "w", encoding="utf-8") as f:
    f.write(sony_service_code)
