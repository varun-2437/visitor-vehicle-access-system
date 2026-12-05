package com.vvas.access.ui.camera

import android.Manifest
import android.content.pm.PackageManager
import android.os.Bundle
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import android.widget.Toast
import androidx.activity.result.contract.ActivityResultContracts
import androidx.camera.core.CameraSelector
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.ImageProxy
import androidx.camera.core.Preview
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.core.content.ContextCompat
import androidx.fragment.app.Fragment
import androidx.lifecycle.lifecycleScope
import com.google.zxing.BarcodeFormat
import com.google.zxing.BinaryBitmap
import com.google.zxing.DecodeHintType
import com.google.zxing.MultiFormatReader
import com.google.zxing.PlanarYUVLuminanceSource
import com.google.zxing.common.HybridBinarizer
import com.vvas.access.R
import com.vvas.access.data.api.ApiClient
import com.vvas.access.data.model.GateQrSubmitRequest
import com.vvas.access.databinding.FragmentGateQrScannerBinding
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors

/**
 * Dedicated QR Scanner Screen:
 * Scans visitor QR passes via CameraX + ZXing and sends the decoded token/pass details
 * directly to Supabase so the Guard Web Dashboard can approve Entry or Exit.
 */
class GateQrScannerFragment : Fragment() {

    private var _binding: FragmentGateQrScannerBinding? = null
    private val binding get() = _binding!!

    private lateinit var cameraExecutor: ExecutorService
    private var cameraProvider: ProcessCameraProvider? = null
    private var lensFacing = CameraSelector.LENS_FACING_BACK

    private var lastScanMillis = 0L
    private var lastToken: String? = null
    private var lastTokenMillis = 0L

    private val qrReader = MultiFormatReader().apply {
        setHints(mapOf(DecodeHintType.POSSIBLE_FORMATS to listOf(BarcodeFormat.QR_CODE)))
    }

    private val permissionLauncher =
        registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
            if (granted) startCamera() else {
                Toast.makeText(requireContext(), "Camera permission required to scan QR codes", Toast.LENGTH_LONG).show()
            }
        }

    override fun onCreateView(
        inflater: LayoutInflater,
        container: ViewGroup?,
        savedInstanceState: Bundle?
    ): View {
        _binding = FragmentGateQrScannerBinding.inflate(inflater, container, false)
        return binding.root
    }

    override fun onViewCreated(view: View, savedInstanceState: Bundle?) {
        super.onViewCreated(view, savedInstanceState)
        cameraExecutor = Executors.newSingleThreadExecutor()

        binding.btnQrFlipCamera.setOnClickListener {
            lensFacing = if (lensFacing == CameraSelector.LENS_FACING_BACK) {
                CameraSelector.LENS_FACING_FRONT
            } else {
                CameraSelector.LENS_FACING_BACK
            }
            bindCamera()
        }

        if (ContextCompat.checkSelfPermission(requireContext(), Manifest.permission.CAMERA) ==
            PackageManager.PERMISSION_GRANTED
        ) {
            startCamera()
        } else {
            permissionLauncher.launch(Manifest.permission.CAMERA)
        }
    }

    private fun startCamera() {
        val future = ProcessCameraProvider.getInstance(requireContext())
        future.addListener({
            if (_binding == null) return@addListener
            cameraProvider = future.get()
            bindCamera()
        }, ContextCompat.getMainExecutor(requireContext()))
    }

    private fun bindCamera() {
        val provider = cameraProvider ?: return
        val preview = Preview.Builder().build().also {
            it.setSurfaceProvider(binding.qrPreviewView.surfaceProvider)
        }
        val analyzer = ImageAnalysis.Builder()
            .setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST)
            .build()
            .also {
                it.setAnalyzer(cameraExecutor) { proxy -> analyzeFrame(proxy) }
            }
        val selector = CameraSelector.Builder().requireLensFacing(lensFacing).build()
        try {
            provider.unbindAll()
            provider.bindToLifecycle(viewLifecycleOwner, selector, preview, analyzer)
        } catch (e: Exception) {
            binding.tvQrResultTitle.text = "Camera Error"
            binding.tvQrResultDetail.text = e.localizedMessage ?: "Unable to start camera"
        }
    }

    private fun analyzeFrame(imageProxy: ImageProxy) {
        val now = System.currentTimeMillis()
        if (now - lastScanMillis < 350L) {
            imageProxy.close()
            return
        }
        lastScanMillis = now

        val token = try {
            val plane = imageProxy.planes.firstOrNull()
            if (plane == null) null else {
                val buf = plane.buffer
                val bytes = ByteArray(buf.remaining())
                buf.get(bytes)
                val source = PlanarYUVLuminanceSource(
                    bytes, imageProxy.width, imageProxy.height, 0, 0, imageProxy.width, imageProxy.height, false
                )
                qrReader.decodeWithState(BinaryBitmap(HybridBinarizer(source))).text?.trim()
            }
        } catch (_: Exception) {
            null
        } finally {
            qrReader.reset()
            imageProxy.close()
        }

        if (!token.isNullOrBlank()) {
            val isRepeat = token == lastToken && (now - lastTokenMillis < 5000L)
            if (!isRepeat) {
                lastToken = token
                lastTokenMillis = now
                submitQrToGuard(token)
            }
        }
    }

    private fun submitQrToGuard(token: String) {
        val ctx = context ?: return
        lifecycleScope.launch(Dispatchers.IO) {
            runCatching {
                ApiClient.getService(ctx).submitGateQrScan(GateQrSubmitRequest(token, "GateCam QR Scanner"))
            }.onSuccess { res ->
                withContext(Dispatchers.Main) {
                    if (_binding == null) return@withContext
                    if (res.submitted) {
                        val statusLabel = (res.passStatus ?: "not_inside").replace("_", " ").uppercase()
                        binding.tvQrResultTitle.text = "Sent to Guard: ${res.vehicleNumber ?: "PASS"}"
                        binding.tvQrResultTitle.setTextColor(ContextCompat.getColor(ctx, R.color.status_in_campus))
                        binding.tvQrResultDetail.text =
                            "${res.visitorName ?: "Visitor"} • Status: $statusLabel\nGuard can now Approve Entry/Exit on Web Dashboard."
                        binding.tvQrScanHint.text = "Sent: ${res.vehicleNumber ?: token.take(12)}"
                        if (!res.duplicate) {
                            Toast.makeText(ctx, res.message, Toast.LENGTH_SHORT).show()
                        }
                    } else {
                        binding.tvQrResultTitle.text = "Invalid / Unknown QR"
                        binding.tvQrResultTitle.setTextColor(ContextCompat.getColor(ctx, R.color.status_expired))
                        binding.tvQrResultDetail.text = res.message.ifEmpty { "Pass not found in database" }
                    }
                }
            }
        }
    }

    override fun onDestroyView() {
        super.onDestroyView()
        if (::cameraExecutor.isInitialized) cameraExecutor.shutdown()
        _binding = null
    }
}
