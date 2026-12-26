package com.vvas.access.utils

import androidx.camera.core.ImageProxy
import com.google.zxing.BinaryBitmap
import com.google.zxing.MultiFormatReader
import com.google.zxing.PlanarYUVLuminanceSource
import com.google.zxing.common.HybridBinarizer

/**
 * Decodes QR tokens from CameraX YUV_420_888 frames while respecting plane rowStride
 * padding so scans succeed reliably across devices with non-compact row strides.
 */
object QrFrameDecoder {
    fun decodeYPlane(imageProxy: ImageProxy, reader: MultiFormatReader): String? {
        return try {
            val plane = imageProxy.planes.firstOrNull() ?: return null
            val buffer = plane.buffer
            val remaining = buffer.remaining()
            if (remaining <= 0) return null
            val bytes = ByteArray(remaining)
            buffer.get(bytes)
            buffer.rewind()

            val rowStride = plane.rowStride.coerceAtLeast(imageProxy.width)
            val cropWidth = minOf(imageProxy.width, rowStride)
            val maxRows = minOf(imageProxy.height, remaining / rowStride.coerceAtLeast(1))
            if (cropWidth <= 0 || maxRows <= 0) return null

            val source = PlanarYUVLuminanceSource(
                bytes,
                rowStride,
                maxRows,
                0,
                0,
                cropWidth,
                maxRows,
                false
            )
            reader.decodeWithState(BinaryBitmap(HybridBinarizer(source))).text?.trim()
        } catch (_: Exception) {
            null
        } finally {
            reader.reset()
        }
    }
}
