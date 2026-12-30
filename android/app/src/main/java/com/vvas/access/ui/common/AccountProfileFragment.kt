package com.vvas.access.ui.common

import android.content.Intent
import android.os.Bundle
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import androidx.fragment.app.Fragment
import androidx.lifecycle.lifecycleScope
import com.vvas.access.data.storage.SessionManager
import com.vvas.access.databinding.FragmentAccountProfileBinding
import com.vvas.access.ui.auth.LoginActivity
import com.vvas.access.utils.PasswordChangeDialog

class AccountProfileFragment : Fragment() {

    private var _binding: FragmentAccountProfileBinding? = null
    private val binding get() = _binding!!

    override fun onCreateView(
        inflater: LayoutInflater,
        container: ViewGroup?,
        savedInstanceState: Bundle?
    ): View {
        _binding = FragmentAccountProfileBinding.inflate(inflater, container, false)
        return binding.root
    }

    override fun onViewCreated(view: View, savedInstanceState: Bundle?) {
        super.onViewCreated(view, savedInstanceState)
        val session = SessionManager(requireContext())
        val user = session.currentUser

        binding.tvProfileFullName.text = user?.fullName ?: user?.username ?: "User"
        binding.tvProfileUsername.text = "@${user?.username ?: "—"} • ${user?.role?.uppercase() ?: "USER"}"
        binding.tvProfileEmail.text = "Email: ${user?.email ?: "—"}"
        val role = user?.role?.lowercase() ?: ""
        val unitLabel = if (role == "faculty") "Dept / Cabin" else if (role == "parent" || role == "student") "Student / Roll No" else "Unit / Flat"
        binding.tvProfileFlat.text = "$unitLabel: ${user?.flatNumber?.takeIf { it.isNotBlank() } ?: "Campus Gate / Staff"}"
        binding.tvProfileEndpoint.visibility = View.GONE

        if (role in listOf("parent", "faculty", "student", "resident")) {
            binding.btnProfilePermanentVehicle.visibility = View.VISIBLE
            binding.btnProfilePermanentVehicle.setOnClickListener {
                com.vvas.access.utils.PermanentVehicleDialog.show(parentFragmentManager)
            }
        } else {
            binding.btnProfilePermanentVehicle.visibility = View.GONE
        }

        if (role == "guard" || role == "admin") {
            binding.btnProfileServiceSettings.visibility = View.VISIBLE
            binding.btnProfileServiceSettings.setOnClickListener {
                com.vvas.access.utils.ServiceSettingsDialog.show(
                    requireContext(),
                    viewLifecycleOwner.lifecycleScope
                )
            }
        } else {
            binding.btnProfileServiceSettings.visibility = View.GONE
        }

        binding.btnProfileChangePassword.setOnClickListener {
            PasswordChangeDialog.show(requireContext(), viewLifecycleOwner.lifecycleScope)
        }

        binding.btnProfileLogout.setOnClickListener {
            session.clearSession()
            val intent = Intent(requireContext(), LoginActivity::class.java)
            intent.flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK
            startActivity(intent)
            activity?.finish()
        }
    }

    override fun onDestroyView() {
        super.onDestroyView()
        _binding = null
    }
}
