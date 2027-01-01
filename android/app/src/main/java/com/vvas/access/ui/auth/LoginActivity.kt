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

    override fun onDestroy() {
        backendStatusMonitor?.shutdown()
        backendStatusMonitor = null
        super.onDestroy()
    }

    private fun applyWindowInsets() {
        val initialHeroTop = binding.heroHeader.paddingTop
        val initialRootBottom = binding.loginRoot.paddingBottom
        ViewCompat.setOnApplyWindowInsetsListener(binding.loginRoot) { _, windowInsets ->
            val bars = windowInsets.getInsets(
                WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout()
            )
            val ime = windowInsets.getInsets(WindowInsetsCompat.Type.ime())
            binding.heroHeader.setPadding(
                binding.heroHeader.paddingLeft,
                initialHeroTop + bars.top,
                binding.heroHeader.paddingRight,
                binding.heroHeader.paddingBottom
            )
            binding.loginRoot.setPadding(
                bars.left,
                0,
                bars.right,
                initialRootBottom + maxOf(bars.bottom, ime.bottom)
            )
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
            val padV = (14 * dp).toInt()
            val fieldH = (46 * dp).toInt()
            val gap = (10 * dp).toInt()

            val container = android.widget.LinearLayout(this).apply {
                orientation = android.widget.LinearLayout.VERTICAL
                setBackgroundColor(android.graphics.Color.WHITE)
                setPadding(padH, padV, padH, padV / 2)
            }

            fun styledField(hintText: String, type: Int): android.widget.EditText =
                android.widget.EditText(this).apply {
                    hint = hintText
                    inputType = type
                    setTextColor(android.graphics.Color.parseColor("#0F172A"))
                    setHintTextColor(android.graphics.Color.parseColor("#94A3B8"))
                    textSize = 14f
                    setPadding((14 * dp).toInt(), 0, (14 * dp).toInt(), 0)
                    background = android.graphics.drawable.GradientDrawable().apply {
                        setColor(android.graphics.Color.parseColor("#F8FAFC"))
                        setStroke((1 * dp).toInt(), android.graphics.Color.parseColor("#CBD5E1"))
                        cornerRadius = 10 * dp
                    }
                    layoutParams = android.widget.LinearLayout.LayoutParams(
                        android.widget.LinearLayout.LayoutParams.MATCH_PARENT,
                        fieldH
                    ).apply { bottomMargin = gap }
                }

            val etFullName = styledField("Full Name *", android.text.InputType.TYPE_CLASS_TEXT or android.text.InputType.TYPE_TEXT_VARIATION_PERSON_NAME)
            val etUsername = styledField("Username *", android.text.InputType.TYPE_CLASS_TEXT)
            val etEmail = styledField("Email *", android.text.InputType.TYPE_CLASS_TEXT or android.text.InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS)
            val etPassword = styledField("Password (min 6 chars) *", android.text.InputType.TYPE_CLASS_TEXT or android.text.InputType.TYPE_TEXT_VARIATION_PASSWORD)
            val etFlat = styledField("Student Name / Roll No", android.text.InputType.TYPE_CLASS_TEXT)

            val tvPasswordHint = android.widget.TextView(this).apply {
                text = "Password must be at least 6 characters. All fields marked * are required."
                textSize = 11f
                setTextColor(android.graphics.Color.parseColor("#64748B"))
                setPadding((2 * dp).toInt(), 0, 0, gap)
            }

            val roleLabel = android.widget.TextView(this).apply {
                text = "Account Role *"
                textSize = 12f
                setTypeface(typeface, android.graphics.Typeface.BOLD)
                setTextColor(android.graphics.Color.parseColor("#475569"))
                setPadding(0, (2 * dp).toInt(), 0, (4 * dp).toInt())
            }

            val roleEntries = listOf(
                "Parent" to "parent",
                "Student" to "student",
                "Resident" to "resident",
                "Faculty" to "faculty",
                "Security Guard" to "guard",
                "GateCam (Camera Node)" to "camera",
                "Other" to "other"
            )
            val spRole = android.widget.Spinner(this).apply {
                adapter = android.widget.ArrayAdapter(
                    this@LoginActivity,
                    android.R.layout.simple_spinner_dropdown_item,
                    roleEntries.map { it.first }
                )
                background = android.graphics.drawable.GradientDrawable().apply {
                    setColor(android.graphics.Color.parseColor("#F8FAFC"))
                    setStroke((1 * dp).toInt(), android.graphics.Color.parseColor("#CBD5E1"))
                    cornerRadius = 10 * dp
                }
                layoutParams = android.widget.LinearLayout.LayoutParams(
                    android.widget.LinearLayout.LayoutParams.MATCH_PARENT,
                    fieldH
                ).apply { bottomMargin = gap }
            }

            spRole.onItemSelectedListener = object : android.widget.AdapterView.OnItemSelectedListener {
                override fun onItemSelected(parent: android.widget.AdapterView<*>?, view: View?, position: Int, id: Long) {
                    val selectedRole = roleEntries[position].second
                    when (selectedRole) {
                        "parent", "student" -> {
                            etFlat.visibility = View.VISIBLE
                            etFlat.hint = "Student Roll No *"
                        }
                        "faculty" -> {
                            etFlat.visibility = View.VISIBLE
                            etFlat.hint = "Department / Cabin *"
                        }
                        "resident" -> {
                            etFlat.visibility = View.VISIBLE
                            etFlat.hint = "Flat / Unit Number *"
                        }
                        "other" -> {
                            etFlat.visibility = View.VISIBLE
                            etFlat.hint = "Role / Description (optional)"
                        }
                        else -> {
                            etFlat.visibility = View.GONE
                        }
                    }
                }
                override fun onNothingSelected(parent: android.widget.AdapterView<*>?) {}
            }

            container.addView(etFullName)
            container.addView(etUsername)
            container.addView(etEmail)
            container.addView(etPassword)
            container.addView(tvPasswordHint)
            container.addView(roleLabel)
            container.addView(spRole)
            container.addView(etFlat)

            val scrollWrapper = android.widget.ScrollView(this).apply {
                isFillViewport = true
                addView(container)
            }

            val dialog = com.google.android.material.dialog.MaterialAlertDialogBuilder(
                this,
                com.google.android.material.R.style.ThemeOverlay_Material3_MaterialAlertDialog
            )
                .setTitle("Create New Account")
                .setView(scrollWrapper)
                .setNegativeButton("Cancel", null)
                .setPositiveButton("Create Account", null)
                .create()

            dialog.setOnShowListener {
                dialog.window?.setBackgroundDrawable(android.graphics.drawable.GradientDrawable().apply {
                    setColor(android.graphics.Color.WHITE)
                    cornerRadius = 18 * dp
                })
                dialog.getButton(android.app.AlertDialog.BUTTON_POSITIVE).setOnClickListener {
                    val fullName = etFullName.text.toString().trim()
                    val username = etUsername.text.toString().trim()
                    val email = etEmail.text.toString().trim()
                    val password = etPassword.text.toString()
                    val role = roleEntries[spRole.selectedItemPosition].second
                    val flat = etFlat.text.toString().trim().ifEmpty { null }

                    var hasError = false
                    if (fullName.isEmpty()) { etFullName.error = "Full name is required"; hasError = true }
                    if (username.isEmpty()) { etUsername.error = "Username is required"; hasError = true }
                    if (email.isEmpty()) { etEmail.error = "Email is required"; hasError = true }
                    if (password.length < 6) {
                        etPassword.error = "Min 6 characters required"
                        tvPasswordHint.setTextColor(android.graphics.Color.parseColor("#DC2626"))
                        hasError = true
                    } else {
                        tvPasswordHint.setTextColor(android.graphics.Color.parseColor("#64748B"))
                    }
                    if (hasError) return@setOnClickListener

                    dialog.dismiss()
                    lifecycleScope.launch {
                        try {
                            ApiClient.getService(this@LoginActivity).register(
                                com.vvas.access.data.model.RegisterRequest(
                                    username = username,
                                    email = email,
                                    password = password,
                                    fullName = fullName,
                                    role = role,
                                    flatNumber = if (role == "guard" || role == "camera") null else flat
                                )
                            )
                            binding.etUsername.setText(username)
                            val roleDisplay = roleEntries[spRole.selectedItemPosition].first
                            com.google.android.material.dialog.MaterialAlertDialogBuilder(this@LoginActivity)
                                .setTitle("Account Created")
                                .setMessage("$roleDisplay account submitted! Awaiting Admin approval before sign-in.")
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
                dialog.getButton(android.app.AlertDialog.BUTTON_POSITIVE)
                    .setTextColor(androidx.core.content.ContextCompat.getColor(this@LoginActivity, com.vvas.access.R.color.primary_crimson))
                dialog.getButton(android.app.AlertDialog.BUTTON_NEGATIVE)
                    .setTextColor(android.graphics.Color.parseColor("#475569"))
            }
            dialog.show()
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
