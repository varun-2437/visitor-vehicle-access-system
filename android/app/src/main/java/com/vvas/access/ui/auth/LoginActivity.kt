package com.vvas.access.ui.auth

import android.content.Intent
import android.os.Bundle
import android.view.View
import android.widget.Toast
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.lifecycle.lifecycleScope
import com.vvas.access.BuildConfig
import com.vvas.access.MainActivity
import com.vvas.access.data.api.ApiClient
import com.vvas.access.data.model.LoginRequest
import com.vvas.access.data.storage.SessionManager
import com.vvas.access.databinding.ActivityLoginBinding
import com.vvas.access.utils.BackendStatusMonitor
import kotlinx.coroutines.launch

class LoginActivity : AppCompatActivity() {

    private lateinit var binding: ActivityLoginBinding
    private lateinit var sessionManager: SessionManager
    private var backendStatusMonitor: BackendStatusMonitor? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        sessionManager = SessionManager(this)

        // If already logged in, skip directly to MainActivity
        if (sessionManager.isLoggedIn) {
            navigateToMain()
            return
        }

        WindowCompat.setDecorFitsSystemWindows(window, false)
        WindowCompat.getInsetsController(window, window.decorView).apply {
            isAppearanceLightStatusBars = false
        }

        binding = ActivityLoginBinding.inflate(layoutInflater)
        setContentView(binding.root)

        applyWindowInsets()
        binding.tvAppVersion.text =
            "VVAS Mobile v${BuildConfig.VERSION_NAME} (Build ${BuildConfig.VERSION_CODE})"
        setupServerConfig()
        setupQuickFillButtons()
        setupLoginButton()
        setupCreateAccountButton()
        backendStatusMonitor = BackendStatusMonitor(binding.tvBackendStatus)
        com.vvas.access.utils.AnimationUtils.animateEntrance(binding.root, delayMs = 30L, durationMs = 360L)
        com.vvas.access.utils.AnimationUtils.addPressScale(binding.btnSignIn)
    }

    override fun onResume() {
        super.onResume()
        backendStatusMonitor?.start()
    }

    override fun onPause() {
        super.onPause()
        backendStatusMonitor?.stop()
    }

    private fun applyWindowInsets() {
        val initialHeroTop = binding.heroHeader.paddingTop
        val initialRootBottom = binding.loginRoot.paddingBottom
        ViewCompat.setOnApplyWindowInsetsListener(binding.loginRoot) { _, windowInsets ->
            val bars = windowInsets.getInsets(
                WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout()
            )
            binding.heroHeader.setPadding(
                binding.heroHeader.paddingLeft,
                initialHeroTop + bars.top,
                binding.heroHeader.paddingRight,
                binding.heroHeader.paddingBottom
            )
            binding.loginRoot.setPadding(bars.left, 0, bars.right, initialRootBottom + bars.bottom)
            WindowInsetsCompat.CONSUMED
        }
    }

    private fun setupServerConfig() {
        binding.etServerUrl.setText(sessionManager.serverUrl)

        binding.tvToggleServerSettings.setOnClickListener {
            val isVisible = binding.layoutServerSettings.visibility == View.VISIBLE
            binding.layoutServerSettings.visibility = if (isVisible) View.GONE else View.VISIBLE
        }

        binding.btnSaveServerUrl.setOnClickListener {
            val url = binding.etServerUrl.text.toString().trim()
            if (url.isNotEmpty()) {
                sessionManager.serverUrl = url
                ApiClient.resetClient()
                Toast.makeText(this, "API Server URL updated!", Toast.LENGTH_SHORT).show()
                binding.layoutServerSettings.visibility = View.GONE
            }
        }
    }

    private fun setupQuickFillButtons() {
        binding.btnQuickResident.setOnClickListener {
            binding.etUsername.setText("varun")
            binding.etPassword.setText("pass123")
        }
        binding.btnQuickGuard.setOnClickListener {
            binding.etUsername.setText("guard1")
            binding.etPassword.setText("pass123")
        }
        binding.btnQuickAdmin.setOnClickListener {
            binding.etUsername.setText("admin")
            binding.etPassword.setText("admin123")
        }
        binding.btnQuickCamera.setOnClickListener {
            binding.etUsername.setText("gatecam")
            binding.etPassword.setText("gatecam123")
        }
    }

    private fun setupLoginButton() {
        binding.btnSignIn.setOnClickListener {
            val username = binding.etUsername.text.toString().trim()
            val password = binding.etPassword.text.toString().trim()

            if (username.isEmpty() || password.isEmpty()) {
                Toast.makeText(this, "Please enter both username and password", Toast.LENGTH_SHORT).show()
                return@setOnClickListener
            }

            if (!BackendStatusMonitor.isInternetAvailable(this)) {
                com.vvas.access.utils.AnimationUtils.shakeView(binding.btnSignIn)
                Toast.makeText(
                    this,
                    "No internet connection. Please connect to Wi-Fi or mobile data.",
                    Toast.LENGTH_LONG
                ).show()
                return@setOnClickListener
            }

            performLogin(username, password)
        }
    }

    private fun performLogin(username: String, password: String) {
        binding.btnSignIn.isEnabled = false
        binding.progressBar.visibility = View.VISIBLE

        lifecycleScope.launch {
            try {
                val api = ApiClient.getService(this@LoginActivity)
                val tokenResponse = api.login(LoginRequest(username, password))

                // Save access token
                sessionManager.authToken = tokenResponse.accessToken

                // Fetch full user profile
                val userProfile = api.getProfile()
                sessionManager.currentUser = userProfile

                Toast.makeText(
                    this@LoginActivity,
                    "Welcome, ${userProfile.fullName} (${userProfile.role.uppercase()})",
                    Toast.LENGTH_SHORT
                ).show()

                navigateToMain()
            } catch (e: Exception) {
                com.vvas.access.utils.AnimationUtils.shakeView(binding.btnSignIn)
                val noNet = !BackendStatusMonitor.isInternetAvailable(this@LoginActivity) ||
                    e is java.net.UnknownHostException ||
                    e is java.net.ConnectException
                val errMsg = if (noNet) {
                    "No internet connection. Please connect to the internet and try again."
                } else {
                    "Login error: ${e.localizedMessage ?: "Check credentials."}"
                }
                Toast.makeText(this@LoginActivity, errMsg, Toast.LENGTH_LONG).show()
            } finally {
                binding.btnSignIn.isEnabled = true
                binding.progressBar.visibility = View.GONE
            }
        }
    }

    private fun setupCreateAccountButton() {
        com.vvas.access.utils.AnimationUtils.addPressScale(binding.btnCreateAccount)
        binding.btnCreateAccount.setOnClickListener {
            val dp = resources.displayMetrics.density
            val padH = (20 * dp).toInt()
            val padV = (12 * dp).toInt()
            val fieldH = (44 * dp).toInt()
            val gap = (8 * dp).toInt()

            val container = android.widget.LinearLayout(this).apply {
                orientation = android.widget.LinearLayout.VERTICAL
                setPadding(padH, padV, padH, padV / 2)
            }

            fun styledField(hintText: String, type: Int): android.widget.EditText =
                android.widget.EditText(this).apply {
                    hint = hintText
                    inputType = type
                    setBackgroundResource(com.vvas.access.R.drawable.bg_input_field)
                    setTextColor(androidx.core.content.ContextCompat.getColor(this@LoginActivity, com.vvas.access.R.color.text_primary))
                    setHintTextColor(androidx.core.content.ContextCompat.getColor(this@LoginActivity, com.vvas.access.R.color.text_muted))
                    textSize = 14f
                    setPadding((14 * dp).toInt(), 0, (14 * dp).toInt(), 0)
                    layoutParams = android.widget.LinearLayout.LayoutParams(
                        android.widget.LinearLayout.LayoutParams.MATCH_PARENT,
                        fieldH
                    ).apply { bottomMargin = gap }
                }

            val etFullName = styledField("Full Name *", android.text.InputType.TYPE_CLASS_TEXT or android.text.InputType.TYPE_TEXT_VARIATION_PERSON_NAME)
            val etUsername = styledField("Username *", android.text.InputType.TYPE_CLASS_TEXT)
            val etEmail = styledField("Email *", android.text.InputType.TYPE_CLASS_TEXT or android.text.InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS)
            val etPassword = styledField("Password (min 6 chars) *", android.text.InputType.TYPE_CLASS_TEXT or android.text.InputType.TYPE_TEXT_VARIATION_PASSWORD)
            val etFlat = styledField("Flat / Unit Number (e.g. A-204)", android.text.InputType.TYPE_CLASS_TEXT)

            val roleLabel = android.widget.TextView(this).apply {
                text = "Account Role"
                textSize = 12f
                setTextColor(androidx.core.content.ContextCompat.getColor(this@LoginActivity, com.vvas.access.R.color.text_secondary))
                setPadding(0, (4 * dp).toInt(), 0, (4 * dp).toInt())
            }
            val rgRole = android.widget.RadioGroup(this).apply {
                orientation = android.widget.RadioGroup.VERTICAL
            }
            val rbResident = android.widget.RadioButton(this).apply {
                text = "Parent (Requires Admin Approval)"
                isChecked = true
                setTextColor(androidx.core.content.ContextCompat.getColor(this@LoginActivity, com.vvas.access.R.color.text_primary))
            }
            val rbFaculty = android.widget.RadioButton(this).apply {
                text = "Faculty (Requires Admin Approval)"
                setTextColor(androidx.core.content.ContextCompat.getColor(this@LoginActivity, com.vvas.access.R.color.text_primary))
            }
            val rbGuard = android.widget.RadioButton(this).apply {
                text = "Guard (Requires Admin Approval)"
                setTextColor(androidx.core.content.ContextCompat.getColor(this@LoginActivity, com.vvas.access.R.color.text_primary))
            }
            rgRole.addView(rbResident)
            rgRole.addView(rbFaculty)
            rgRole.addView(rbGuard)

            rgRole.setOnCheckedChangeListener { _, checkedId ->
                etFlat.visibility = if (checkedId == rbGuard.id) View.GONE else View.VISIBLE
                etFlat.hint = if (checkedId == rbFaculty.id) "Department / Cabin" else "Student Roll No / Flat"
            }

            container.addView(etFullName)
            container.addView(etUsername)
            container.addView(etEmail)
            container.addView(etPassword)
            container.addView(roleLabel)
            container.addView(rgRole)
            container.addView(etFlat)

            com.google.android.material.dialog.MaterialAlertDialogBuilder(this)
                .setTitle("Create New Account")
                .setIcon(com.vvas.access.R.drawable.ic_person)
                .setView(container)
                .setNegativeButton("Cancel", null)
                .setPositiveButton("Create Account") { _, _ ->
                    val fullName = etFullName.text.toString().trim()
                    val username = etUsername.text.toString().trim()
                    val email = etEmail.text.toString().trim()
                    val password = etPassword.text.toString()
                    val role = when {
                        rbGuard.isChecked -> "guard"
                        rbFaculty.isChecked -> "faculty"
                        else -> "parent"
                    }
                    val flat = etFlat.text.toString().trim().ifEmpty { null }

                    if (fullName.isEmpty() || username.isEmpty() || email.isEmpty() || password.length < 6) {
                        Toast.makeText(
                            this,
                            "Please fill all required fields (password min 6 chars)",
                            Toast.LENGTH_LONG
                        ).show()
                        return@setPositiveButton
                    }

                    lifecycleScope.launch {
                        try {
                            ApiClient.getService(this@LoginActivity).register(
                                com.vvas.access.data.model.RegisterRequest(
                                    username = username,
                                    email = email,
                                    password = password,
                                    fullName = fullName,
                                    role = role,
                                    flatNumber = if (role == "guard") null else flat
                                )
                            )
                            binding.etUsername.setText(username)
                            val msg = if (role == "guard") {
                                "Guard account submitted! An Admin must approve your account before you can sign in."
                            } else if (role == "faculty") {
                                "Faculty account created! Awaiting Admin approval."
                            } else {
                                "Parent account created! Awaiting Admin approval."
                            }
                            com.google.android.material.dialog.MaterialAlertDialogBuilder(this@LoginActivity)
                                .setTitle("Account Created")
                                .setMessage(msg)
                                .setPositiveButton("OK", null)
                                .show()
                        } catch (e: Exception) {
                            Toast.makeText(
                                this@LoginActivity,
                                "Signup failed: ${e.localizedMessage ?: "Check details"}",
                                Toast.LENGTH_LONG
                            ).show()
                        }
                    }
                }
                .show()
        }
    }

    private fun navigateToMain() {
        val intent = Intent(this, MainActivity::class.java)
        intent.flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK
        startActivity(intent)
        @Suppress("DEPRECATION")
        overridePendingTransition(com.vvas.access.R.anim.fade_slide_up, com.vvas.access.R.anim.fade_out)
        finish()
    }
}
