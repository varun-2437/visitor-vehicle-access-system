package com.vvas.access.ui.common

import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.os.Bundle
import android.view.Gravity
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import androidx.fragment.app.Fragment
import androidx.lifecycle.lifecycleScope
import com.vvas.access.data.api.ApiClient
import com.vvas.access.data.storage.SessionManager
import com.vvas.access.databinding.FragmentRfidRegistryBinding
import com.vvas.access.utils.RfidRegistryDialog
import kotlinx.coroutines.launch

class RfidRegistryFragment : Fragment() {

    private var _binding: FragmentRfidRegistryBinding? = null
    private val binding get() = _binding!!

    private var canManage: Boolean = false

    override fun onCreateView(
        inflater: LayoutInflater,
        container: ViewGroup?,
        savedInstanceState: Bundle?
    ): View {
        _binding = FragmentRfidRegistryBinding.inflate(inflater, container, false)
        return binding.root
    }

    override fun onViewCreated(view: View, savedInstanceState: Bundle?) {
        super.onViewCreated(view, savedInstanceState)
        canManage = SessionManager(requireContext()).userRole == "admin"

        if (canManage) {
            binding.btnRfidAdd.visibility = View.VISIBLE
            binding.btnRfidHardware.visibility = View.VISIBLE
            binding.btnRfidAdd.setOnClickListener {
                RfidRegistryDialog.openRegisterDialog(requireContext(), viewLifecycleOwner.lifecycleScope) {
                    loadTags()
                }
            }
            binding.btnRfidHardware.setOnClickListener {
                RfidRegistryDialog.openHardwareMenu(requireContext(), viewLifecycleOwner.lifecycleScope, canManage) {
                    loadTags()
                }
            }
        }

        binding.btnRfidRefresh.setOnClickListener { loadTags() }
        loadTags()
    }

    private fun loadTags() {
        binding.progressRfid.visibility = View.VISIBLE
        binding.tvRfidEmpty.visibility = View.GONE
        binding.containerRfidList.removeAllViews()

        viewLifecycleOwner.lifecycleScope.launch {
            try {
                val tags = ApiClient.getService(requireContext()).getRfidTags()
                if (_binding == null) return@launch
                binding.progressRfid.visibility = View.GONE
                binding.tvRfidCount.text = "${tags.size} Tags"

                if (tags.isEmpty()) {
                    binding.tvRfidEmpty.visibility = View.VISIBLE
                    return@launch
                }

                val dp = resources.displayMetrics.density
                tags.forEach { t ->
                    val card = LinearLayout(requireContext()).apply {
                        orientation = LinearLayout.VERTICAL
                        setPadding((14 * dp).toInt(), (12 * dp).toInt(), (14 * dp).toInt(), (12 * dp).toInt())
                        background = GradientDrawable().apply {
                            setColor(Color.WHITE)
                            setStroke((1 * dp).toInt(), Color.parseColor("#E2E8F0"))
                            cornerRadius = 12 * dp
                        }
                        layoutParams = LinearLayout.LayoutParams(
                            LinearLayout.LayoutParams.MATCH_PARENT,
                            LinearLayout.LayoutParams.WRAP_CONTENT
                        ).apply { bottomMargin = (10 * dp).toInt() }
                        isClickable = true
                        isFocusable = true
                        setOnClickListener {
                            RfidRegistryDialog.openTagActions(
                                requireContext(),
                                viewLifecycleOwner.lifecycleScope,
                                t,
                                canManage
                            ) { loadTags() }
                        }
                    }

                    val topRow = LinearLayout(requireContext()).apply {
                        orientation = LinearLayout.HORIZONTAL
                        gravity = Gravity.CENTER_VERTICAL
                    }
                    val tvPlate = TextView(requireContext()).apply {
                        text = t.vehicleNumber
                        textSize = 15f
                        setTypeface(typeface, android.graphics.Typeface.BOLD)
                        setTextColor(Color.parseColor("#0F172A"))
                        layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
                    }
                    val tvAccess = TextView(requireContext()).apply {
                        text = if (t.isActive) "ACCESS ACTIVE" else "REVOKED"
                        textSize = 10f
                        setTypeface(typeface, android.graphics.Typeface.BOLD)
                        setTextColor(Color.parseColor(if (t.isActive) "#047857" else "#B91C1C"))
                        setPadding((8 * dp).toInt(), (3 * dp).toInt(), (8 * dp).toInt(), (3 * dp).toInt())
                        background = GradientDrawable().apply {
                            setColor(Color.parseColor(if (t.isActive) "#D1FAE5" else "#FEE2E2"))
                            cornerRadius = 99 * dp
                        }
                    }
                    topRow.addView(tvPlate)
                    topRow.addView(tvAccess)

                    val tvOwner = TextView(requireContext()).apply {
                        text = "${t.ownerName} • ${t.roleLabel}"
                        textSize = 13f
                        setTextColor(Color.parseColor("#334155"))
                        setPadding(0, (4 * dp).toInt(), 0, (2 * dp).toInt())
                    }
                    val tvMeta = TextView(requireContext()).apply {
                        text = "UID: ${t.tagUid}  •  Campus: ${t.lastStatus.uppercase()}"
                        textSize = 11f
                        setTextColor(Color.parseColor("#64748B"))
                    }

                    card.addView(topRow)
                    card.addView(tvOwner)
                    card.addView(tvMeta)
                    binding.containerRfidList.addView(card)
                }
            } catch (e: Exception) {
                if (_binding != null) {
                    binding.progressRfid.visibility = View.GONE
                    Toast.makeText(requireContext(), "Failed to load RFID list: ${e.localizedMessage}", Toast.LENGTH_LONG).show()
                }
            }
        }
    }

    override fun onDestroyView() {
        super.onDestroyView()
        _binding = null
    }
}
