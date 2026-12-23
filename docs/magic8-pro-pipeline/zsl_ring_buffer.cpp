#include "zsl_ring_buffer.hpp"
#include <algorithm>
#include <android/log.h>

#define LOGI(...) __android_log_print(ANDROID_LOG_INFO, "Magic8ZSL", __VA_ARGS__)
#define LOGW(...) __android_log_print(ANDROID_LOG_WARN, "Magic8ZSL", __VA_ARGS__)

namespace magic8 {

ZslRingBuffer::ZslRingBuffer(int32_t width, int32_t height, int32_t maxFrames, uint64_t hardBudgetBytes)
    : width_(width), height_(height), hardBudgetBytes_(hardBudgetBytes) {
    // 16-bit Bayer RAW_SENSOR = 2 bytes per pixel. Reserve 60% of budget max for ring buffer.
    const uint64_t bytesPerFrame = static_cast<uint64_t>(width_) * static_cast<uint64_t>(height_) * 2ULL;
    const uint64_t maxRingBytes = static_cast<uint64_t>(hardBudgetBytes_ * 0.58);
    const int32_t safeMax = bytesPerFrame > 0 ? static_cast<int32_t>(std::max<uint64_t>(3, maxRingBytes / bytesPerFrame)) : 6;
    capacity_ = std::min(maxFrames, safeMax);
    LOGI("ZSL ring configured: %dx%d, capacity=%d frames (%.1f MB)",
         width_, height_, capacity_, (bytesPerFrame * capacity_) / (1024.0 * 1024.0));
}

ZslRingBuffer::~ZslRingBuffer() {
    std::lock_guard<std::mutex> lock(mu_);
    for (auto& slot : ring_) {
        if (slot.hwBuffer) AHardwareBuffer_release(slot.hwBuffer);
        if (slot.image) AImage_delete(slot.image);
    }
    ring_.clear();
    if (reader_) AImageReader_delete(reader_);
}

bool ZslRingBuffer::initialize() {
    // Allocate ring with zero-copy GPU usage flags for direct Vulkan 1.3 VkImportAndroidHardwareBuffer
    const uint64_t usage = AHARDWAREBUFFER_USAGE_GPU_SAMPLED_IMAGE |
                           AHARDWAREBUFFER_USAGE_GPU_DATA_BUFFER;
    media_status_t status = AImageReader_newWithUsage(
        width_, height_, AIMAGE_FORMAT_RAW16, usage, capacity_ + 2, &reader_);
    if (status != AMEDIA_OK || !reader_) {
        LOGW("AImageReader_newWithUsage failed: %d", status);
        return false;
    }

    AImageReader_ImageListener listener{ this, &ZslRingBuffer::onImageAvailable };
    AImageReader_setImageListener(reader_, &listener);
    AImageReader_getWindow(reader_, &window_);
    ring_.resize(capacity_);
    return window_ != nullptr;
}

ANativeWindow* ZslRingBuffer::getSurface() const {
    return window_;
}

void ZslRingBuffer::onImageAvailable(void* context, AImageReader* reader) {
    auto* self = static_cast<ZslRingBuffer*>(context);
    AImage* img = nullptr;
    if (AImageReader_acquireNextImage(reader, &img) == AMEDIA_OK && img) {
        self->handleNewImage(img);
    }
}

void ZslRingBuffer::handleNewImage(AImage* img) {
    int64_t ts = 0;
    AImage_getTimestamp(img, &ts);
    AHardwareBuffer* hb = nullptr;
    if (AImage_getHardwareBuffer(img, &hb) != AMEDIA_OK || !hb) {
        AImage_delete(img);
        return;
    }
    AHardwareBuffer_acquire(hb);

    std::lock_guard<std::mutex> lock(mu_);
    // Find an unpinned slot to evict; if all pinned during heavy burst, drop newest safely
    size_t target = writeIdx_ % ring_.size();
    bool found = false;
    for (size_t i = 0; i < ring_.size(); ++i) {
        size_t idx = (writeIdx_ + i) % ring_.size();
        if (!ring_[idx].pinnedByBurst) {
            target = idx;
            found = true;
            break;
        }
    }
    if (!found) {
        AHardwareBuffer_release(hb);
        AImage_delete(img);
        return;
    }

    if (ring_[target].hwBuffer) AHardwareBuffer_release(ring_[target].hwBuffer);
    if (ring_[target].image) AImage_delete(ring_[target].image);

    ring_[target].image = img;
    ring_[target].hwBuffer = hb;
    ring_[target].meta = FrameMeta{};
    ring_[target].meta.timestampNs = ts;

    // Pair with matching Camera2 CaptureResult metadata if already arrived
    auto it = std::find_if(pendingMeta_.begin(), pendingMeta_.end(),
                           [ts](const FrameMeta& m) { return m.timestampNs == ts; });
    if (it != pendingMeta_.end()) {
        ring_[target].meta = *it;
        pendingMeta_.erase(it);
    }
    writeIdx_ = (target + 1) % ring_.size();
}

void ZslRingBuffer::pushMetadata(const FrameMeta& meta) {
    std::lock_guard<std::mutex> lock(mu_);
    for (auto& slot : ring_) {
        if (slot.image && slot.meta.timestampNs == meta.timestampNs) {
            slot.meta = meta;
            return;
        }
    }
    if (pendingMeta_.size() > 32) pendingMeta_.erase(pendingMeta_.begin());
    pendingMeta_.push_back(meta);
}

std::vector<ZslSlot> ZslRingBuffer::snapshotBurst(int32_t count) {
    std::lock_guard<std::mutex> lock(mu_);
    std::vector<ZslSlot> out;
    out.reserve(std::min<int32_t>(count, static_cast<int32_t>(ring_.size())));
    for (auto& slot : ring_) {
        if (!slot.image || !slot.hwBuffer || slot.pinnedByBurst) continue;
        slot.pinnedByBurst = true;
        AHardwareBuffer_acquire(slot.hwBuffer);
        out.push_back(slot);
        if (static_cast<int32_t>(out.size()) >= count) break;
    }
    std::sort(out.begin(), out.end(), [](const ZslSlot& a, const ZslSlot& b) {
        return a.meta.timestampNs > b.meta.timestampNs; // newest first
    });
    return out;
}

void ZslRingBuffer::releaseBurst(std::vector<ZslSlot>& slots) {
    std::lock_guard<std::mutex> lock(mu_);
    for (auto& taken : slots) {
        for (auto& slot : ring_) {
            if (slot.image == taken.image) {
                slot.pinnedByBurst = false;
                break;
            }
        }
        if (taken.hwBuffer) AHardwareBuffer_release(taken.hwBuffer);
    }
    slots.clear();
}

void ZslRingBuffer::shrinkForMemoryPressure(int32_t targetFrames) {
    std::lock_guard<std::mutex> lock(mu_);
    int32_t target = std::max(3, std::min(capacity_, targetFrames));
    while (static_cast<int32_t>(ring_.size()) > target) {
        auto& back = ring_.back();
        if (back.pinnedByBurst) break;
        if (back.hwBuffer) AHardwareBuffer_release(back.hwBuffer);
        if (back.image) AImage_delete(back.image);
        ring_.pop_back();
    }
    capacity_ = static_cast<int32_t>(ring_.size());
}

} // namespace magic8
