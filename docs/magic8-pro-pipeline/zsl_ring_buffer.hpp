#pragma once

#include <android/hardware_buffer.h>
#include <media/NdkImageReader.h>
#include <cstdint>
#include <mutex>
#include <vector>

namespace magic8 {

struct FrameMeta {
    int64_t timestampNs = 0;
    int32_t iso = 100;
    int64_t exposureNs = 0;
    float oisShiftX = 0.0f;
    float oisShiftY = 0.0f;
    float gyroDeltaRad[3] = {0.0f, 0.0f, 0.0f};
    int32_t focal35mmEq = 23;
};

struct ZslSlot {
    AImage* image = nullptr;
    AHardwareBuffer* hwBuffer = nullptr; // Zero-copy handle imported directly by Vulkan 1.3
    FrameMeta meta;
    bool pinnedByBurst = false;
};

/**
 * Zero-Shutter-Lag (ZSL) AImageReader + AHardwareBuffer ring buffer.
 * Enforces a hard memory ceiling (default 1.2 GB) so MagicOS LMK never kills the app
 * during 12.5 MP or 50 MP RAW_SENSOR bursts.
 */
class ZslRingBuffer {
public:
    ZslRingBuffer(int32_t width, int32_t height, int32_t maxFrames, uint64_t hardBudgetBytes = 1200ULL * 1024ULL * 1024ULL);
    ~ZslRingBuffer();

    bool initialize();
    ANativeWindow* getSurface() const;

    // Called from Camera2 CaptureCallback thread to pair metadata with RAW frame timestamps
    void pushMetadata(const FrameMeta& meta);

    // Pins up to maxFrames (8-12 for 12.5MP, 4-6 for 50MP) with ZERO CPU memcpy
    std::vector<ZslSlot> snapshotBurst(int32_t count);
    void releaseBurst(std::vector<ZslSlot>& slots);

    void shrinkForMemoryPressure(int32_t targetFrames);

private:
    static void onImageAvailable(void* context, AImageReader* reader);
    void handleNewImage(AImage* img);

    int32_t width_;
    int32_t height_;
    int32_t capacity_;
    uint64_t hardBudgetBytes_;

    AImageReader* reader_ = nullptr;
    ANativeWindow* window_ = nullptr;

    std::mutex mu_;
    std::vector<ZslSlot> ring_;
    std::vector<FrameMeta> pendingMeta_;
    size_t writeIdx_ = 0;
};

} // namespace magic8
