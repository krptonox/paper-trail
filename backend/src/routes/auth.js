import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { createHash, randomBytes } from 'node:crypto';
import rateLimit from 'express-rate-limit';
import { OAuth2Client } from 'google-auth-library';
import nodemailer from 'nodemailer';
import { User } from '../models/User.js';
import { requireAuth, signToken } from '../middleware/auth.js';
import { HttpError } from '../middleware/errors.js';
import { config } from '../config.js';

const router = Router();
const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: true, legacyHeaders: false });
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const googleClient = new OAuth2Client(config.googleClientId);
const emailTransport = config.smtpHost && config.smtpUser && config.smtpPass
  ? nodemailer.createTransport({
    host: config.smtpHost,
    port: config.smtpPort,
    secure: config.smtpPort === 465,
    auth: { user: config.smtpUser, pass: config.smtpPass },
  })
  : null;

router.post('/register', authLimiter, async (req, res) => {
  const name = String(req.body?.name || '').trim();
  const email = String(req.body?.email || '').trim().toLowerCase();
  const password = String(req.body?.password || '');

  if (!name) throw new HttpError(400, 'Name is required');
  if (!EMAIL_RE.test(email)) throw new HttpError(400, 'Enter a valid email address');
  if (password.length < 8) throw new HttpError(400, 'Password must be at least 8 characters');
  if (!emailTransport) throw new HttpError(503, 'Email verification is not configured. Please contact the administrator.');

  let user = await User.findOne({ email }).select('+passwordHash +emailVerificationToken +emailVerificationExpiresAt');
  if (user && user.emailVerified !== false) {
    throw new HttpError(409, 'An account with this email already exists');
  }
  if (user && (!user.passwordHash || !(await bcrypt.compare(password, user.passwordHash)))) {
    throw new HttpError(409, 'An account with this email already exists');
  }

  const verificationToken = randomBytes(32).toString('hex');
  if (!user) {
    user = new User({
      name,
      email,
      passwordHash: await bcrypt.hash(password, 10),
      emailVerified: false,
    });
  }
  user.emailVerificationToken = createHash('sha256').update(verificationToken).digest('hex');
  user.emailVerificationExpiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
  await user.save();

  const verificationUrl = `${config.clientOrigin[0]}/verify-email?token=${verificationToken}`;
  try {
    await emailTransport.sendMail({
      from: config.smtpFrom,
      to: email,
      subject: 'Verify your PaperTrail email',
      text: `Hi ${name},\n\nVerify your email address to activate your PaperTrail account:\n${verificationUrl}\n\nThis link expires in 24 hours. If you did not create this account, you can ignore this message.`,
    });
  } catch (err) {
    console.error('Unable to send email verification:', err.message);
    throw new HttpError(502, 'Could not send the verification email. Please try again.');
  }

  res.status(202).json({ message: 'Verification email sent. Check your inbox to activate your account.' });
});

router.post('/verify-email', authLimiter, async (req, res) => {
  const token = String(req.body?.token || '');
  if (!token) throw new HttpError(400, 'Verification token is required');

  const tokenHash = createHash('sha256').update(token).digest('hex');
  const user = await User.findOne({
    emailVerificationToken: tokenHash,
    emailVerificationExpiresAt: { $gt: new Date() },
    emailVerified: false,
  }).select('+emailVerificationToken +emailVerificationExpiresAt');
  if (!user) throw new HttpError(400, 'This verification link is invalid or has expired');

  user.emailVerified = true;
  user.emailVerificationToken = undefined;
  user.emailVerificationExpiresAt = undefined;
  await user.save();
  res.json({ message: 'Email verified. You can now log in.' });
});

router.post('/login', authLimiter, async (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  const password = String(req.body?.password || '');

  if (!EMAIL_RE.test(email)) throw new HttpError(400, 'Enter a valid email address');
  if (!password) throw new HttpError(400, 'Password is required');

  const user = await User.findOne({ email }).select('+passwordHash');
  let passwordMatches = false;

  if (user?.passwordHash) {
    try {
      passwordMatches = await bcrypt.compare(password, user.passwordHash);
    } catch (err) {
      console.error(`Unable to validate password hash for user ${user._id}: ${err.message}`);
    }
  }

  if (!user || !passwordMatches) {
    throw new HttpError(401, 'Incorrect email or password');
  }
  if (user.emailVerified === false) {
    throw new HttpError(403, 'Please verify your email before logging in');
  }
  res.json({ token: signToken(user), user: user.toPublic() });
});

router.post('/google', authLimiter, async (req, res) => {
  const credential = String(req.body?.credential || '');
  if (!credential) throw new HttpError(400, 'Google credential is required');
  if (!config.googleClientId) throw new HttpError(500, 'Google login is not configured');

  let ticket;
  try {
    ticket = await googleClient.verifyIdToken({
      idToken: credential,
      audience: config.googleClientId,
    });
  } catch {
    throw new HttpError(401, 'Google login could not be verified');
  }

  const payload = ticket.getPayload();
  if (!payload?.email_verified || !payload.email || !payload.sub) {
    throw new HttpError(401, 'Google account email could not be verified');
  }

  const email = payload.email.trim().toLowerCase();
  let user = await User.findOne({ $or: [{ googleId: payload.sub }, { email }] });

  if (user) {
    if (!user.googleId) {
      user.googleId = payload.sub;
    }
    user.emailVerified = true;
    user.emailVerificationToken = undefined;
    user.emailVerificationExpiresAt = undefined;
    await user.save();
  } else {
    user = await User.create({
      name: String(payload.name || email.split('@')[0]).trim().slice(0, 80),
      email,
      googleId: payload.sub,
      emailVerified: true,
    });
  }

  res.json({ token: signToken(user), user: user.toPublic() });
});

router.get('/me', requireAuth, async (req, res) => {
  const user = await User.findById(req.userId);
  if (!user) throw new HttpError(401, 'Account not found');
  res.json({ user: user.toPublic() });
});

export default router;
