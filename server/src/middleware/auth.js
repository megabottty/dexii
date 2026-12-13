const { verifyToken } = require('../security');

/**
 * Guards private API routes: reads the sign-in token from the x-auth-token header, checks it
 * (HS256 only, see security.js) and puts the signed-in user on req.user. Answers 401 otherwise.
 */
module.exports = function(req, res, next) {
  // Get token from header
  const token = req.header('x-auth-token');

  // Check if no token
  if (!token) {
    return res.status(401).json({ message: 'No token, authorization denied' });
  }

  // Verify token
  try {
    req.user = verifyToken(token);
    next();
  } catch (err) {
    res.status(401).json({ message: 'Token is not valid' });
  }
};
