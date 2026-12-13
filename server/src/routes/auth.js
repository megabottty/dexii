const express = require('express');
const router = express.Router();
const { verifyToken } = require('../security');
const { register, login, verifyPin, verifyEmail, resendCode, getProfile, requestPasswordReset, resetPassword, setPassword, updateThemePreference, saveThemeInterest, updateProfileSettings, markFirstLoginTourSeen } = require('../controllers/authController');
const auth = require('../middleware/auth');

/**
 * Like the auth middleware, but lets the request through without a token: verify-pin works
 * both signed in and signed out. A valid token (HS256 only) still sets req.user.
 */
const optionalAuth = (req, res, next) => {
  const token = req.header('x-auth-token');
  if (token) {
    try {
      req.user = verifyToken(token);
    } catch (err) {
      // Ignore invalid token and continue
    }
  }
  next();
};

// @route   POST /api/auth/register
router.post('/register', register);

// @route   POST /api/auth/login
router.post('/login', login);
router.post('/verify-pin', optionalAuth, verifyPin);
router.post('/request-password-reset', requestPasswordReset);
router.post('/reset-password', resetPassword);
router.post('/set-password', auth, setPassword);

// @route   POST /api/auth/verify-email
router.post('/verify-email', verifyEmail);

// @route   POST /api/auth/resend-code
router.post('/resend-code', resendCode);

// @route   GET /api/auth/me
// @desc    Get current user profile
router.get('/me', auth, getProfile);

// @route   PUT /api/auth/theme
// @desc    Save the current user's theme choice so it syncs across devices
router.put('/theme', auth, updateThemePreference);
router.put('/theme-interest', auth, saveThemeInterest);
router.put('/profile-settings', auth, updateProfileSettings);

// @route   PUT /api/auth/onboarding
// @desc    Mark the first-login walkthrough as seen for this account
router.put('/onboarding', auth, markFirstLoginTourSeen);

module.exports = router;
