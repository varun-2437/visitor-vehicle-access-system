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
import com.vvas.access.data.model.VerifyQrRequest
import com.vvas.access.data.model.VisitorPass
import com.vvas.access.databinding.FragmentGateQrScannerBinding
import com.vvas.access.ui.resident.PassDetailDialog
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors

/**
 * Dedicated QR Scanner Screen:
 * Scans visitor QR passes via CameraX + ZXing (or manual token entry),
 * displays the full Digital Gate Pass in print-pass layout, and lets the guard
 * continue with Entry / Exit verification seamlessly.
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
    @Volatile
    private var isPassDialogOpen = false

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

        binding.btnToggleManualQr.setOnClickListener {
            val isOpen = binding.layoutManualQrBox.visibility == View.VISIBLE
            binding.layoutManualQrBox.visibility = if (isOpen) View.GONE else View.VISIBLE
            binding.btnToggleManualQr.text = if (isOpen) "Manual Token" else "Hide Manual"
        }

        binding.btnManualViewPass.setOnClickListener {
            val token = binding.etManualQrToken.text.toString().trim()
            if (token.isEmpty()) {
                binding.etManualQrToken.error = "Enter or paste QR token"
                return@setOnClickListener
            }
            lookupAndShowPass(token, notifyWebQueue = false)
        }

        binding.btnManualQrEntry.setOnClickListener {
            val token = binding.etManualQrToken.text.toString().trim()
            if (token.isEmpty()) {
                binding.etManualQrToken.error = "Enter or paste QR token"
                return@setOnClickListener
            }
            verifyAndShowPass(token, "entry")
        }

        binding.btnManualQrExit.setOnClickListener {
            val token = binding.etManualQrToken.text.toString().trim()
            if (token.isEmpty()) {
                binding.etManualQrToken.error = "Enter or paste QR token"
                return@setOnClickListener
            }
            verifyAndShowPass(token, "exit")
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
        if (isPassDialogOpen) {
            imageProxy.close()
            return
        }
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
            val isRepeat = token == lastToken && (now - lastTokenMillis < 4000L)
            if (!isRepeat) {
                lastToken = token
                lastTokenMillis = now
                isPassDialogOpen = true
                activity?.runOnUiThread {
                    if (_binding != null) {
                        binding.etManualQrToken.setText(token)
                        lookupAndShowPass(token, notifyWebQueue = true)
                    }
                }
            }
        }
    }

    private fun lookupAndShowPass(token: String, notifyWebQueue: Boolean) {
        val ctx = context ?: run {
            isPassDialogOpen = false
            return
        }
        binding.tvQrResultTitle.text = "Checking Pass..."
        binding.tvQrResultDetail.text = "Fetching visitor pass details for token ${token.take(14)}..."

        viewLifecycleOwner.lifecycleScope.launch {
            try {
                val api = ApiClient.getService(ctx)
                val passes = withContext(Dispatchers.IO) { api.getTodayPasses(allTime = true) }
                val matched = passes.firstOrNull {
                    it.qrToken.orEmpty().trim().equals(token.trim(), ignoreCase = true)
                }

                if (notifyWebQueue) {
                    launch(Dispatchers.IO) {
                        runCatching { api.submitGateQrScan(GateQrSubmitRequest(token, "GateCam QR Scanner")) }
                    }
                }

                if (_binding == null) return@launch

                if (matched != null) {
                    val statusLabel = (matched.status ?: "not_inside").replace("_", " ").uppercase()
                    binding.tvQrResultTitle.text = "Pass Found: ${matched.vehicleNumber ?: matched.visitorName}"
                    binding.tvQrResultTitle.setTextColor(ContextCompat.getColor(ctx, R.color.status_in_campus))
                    binding.tvQrResultDetail.text = "${matched.visitorName} • $statusLabel"
                    binding.tvQrScanHint.text = "Loaded: ${matched.vehicleNumber ?: matched.visitorName}"
                    showPrintablePassDialog(matched)
                } else {
                    isPassDialogOpen = false
                    binding.tvQrResultTitle.text = "Invalid / Unknown QR"
                    binding.tvQrResultTitle.setTextColor(ContextCompat.getColor(ctx, R.color.status_expired))
                    binding.tvQrResultDetail.text = "No matching visitor pass found for token: $token"
                    Toast.makeText(ctx, "Pass not found in database", Toast.LENGTH_SHORT).show()
                }
            } catch (e: Exception) {
                isPassDialogOpen = false
                if (_binding != null) {
                    binding.tvQrResultTitle.text = "Lookup Error"
                    binding.tvQrResultTitle.setTextColor(ContextCompat.getColor(ctx, R.color.status_expired))
                    binding.tvQrResultDetail.text = e.localizedMessage ?: "Failed to fetch pass"
                }
            }
        }
    }

    private fun verifyAndShowPass(token: String, action: String) {
        val ctx = context ?: return
        binding.btnManualQrEntry.isEnabled = false
        binding.btnManualQrExit.isEnabled = false
        binding.btnManualViewPass.isEnabled = false

        viewLifecycleOwner.lifecycleScope.launch {
            try {
                val api = ApiClient.getService(ctx)
                val res = withContext(Dispatchers.IO) {
                    api.verifyQr(VerifyQrRequest(token, action))
                }
                if (_binding == null) return@launch

                if (res.valid) {
                    binding.tvQrResultTitle.text = "${action.uppercase()} Approved"
                    binding.tvQrResultTitle.setTextColor(ContextCompat.getColor(ctx, R.color.status_in_campus))
                    binding.tvQrResultDetail.text = res.message
                    binding.tvQrScanHint.text = res.visitorPass?.vehicleNumber ?: action.uppercase()
                    Toast.makeText(ctx, res.message, Toast.LENGTH_SHORT).show()

                    launch(Dispatchers.IO) {
                        runCatching {
                            api.triggerGateOpen(
                                mapOf(
                                    "action" to action,
                                    "vehicle_number" to (res.visitorPass?.vehicleNumber ?: ""),
                                    "source" to "android_manual_qr"
                                )
                            )
                        }
                    }

                    res.visitorPass?.let { showPrintablePassDialog(it) }
                } else {
                    binding.tvQrResultTitle.text = "Verification Failed"
                    binding.tvQrResultTitle.setTextColor(ContextCompat.getColor(ctx, R.color.status_expired))
                    binding.tvQrResultDetail.text = res.message
                    Toast.makeText(ctx, res.message, Toast.LENGTH_LONG).show()
                    res.visitorPass?.let { showPrintablePassDialog(it) }
                }
            } catch (e: Exception) {
                if (_binding != null) {
                    binding.tvQrResultTitle.text = "Verification Error"
                    binding.tvQrResultTitle.setTextColor(ContextCompat.getColor(ctx, R.color.status_expired))
                    binding.tvQrResultDetail.text = e.localizedMessage ?: "Failed to verify token"
                }
            } finally {
                if (_binding != null) {
                    binding.btnManualQrEntry.isEnabled = true
                    binding.btnManualQrExit.isEnabled = true
                    binding.btnManualViewPass.isEnabled = true
                }
            }
        }
    }

    private fun showPrintablePassDialog(pass: VisitorPass) {
        val ctx = context ?: run {
            isPassDialogOpen = false
            return
        }
        isPassDialogOpen = true
        val dialog = PassDetailDialog(
            context = ctx,
            pass = pass,
            gateCheckMode = true,
            onPassUpdated = { updatedPass, message ->
                if (_binding != null) {
                    val statusLabel = (updatedPass.status ?: "").replace("_", " ").uppercase()
                    binding.tvQrResultTitle.text = "Updated: ${updatedPass.vehicleNumber ?: updatedPass.visitorName}"
                    binding.tvQrResultTitle.setTextColor(ContextCompat.getColor(ctx, R.color.status_in_campus))
                    binding.tvQrResultDetail.text = "$message ($statusLabel)"
                    binding.tvQrScanHint.text = "${updatedPass.vehicleNumber ?: updatedPass.visitorName} • $statusLabel"
                }
            }
        )
        dialog.setOnDismissListener {
            isPassDialogOpen = false
            lastTokenMillis = System.currentTimeMillis()
        }
        dialog.show()
    }

    override fun onDestroyView() {
        super.onDestroyView()
        if (::cameraExecutor.isInitialized) cameraExecutor.shutdown()
        _binding = null
    }
}
