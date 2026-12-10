const {
  getCollection,
  hashPassword,
  verifyPassword,
  createToken,
  getUserFromRequest,
  getMongoUri,
} = require('./_db');
const {
  normalizeUsername, validateUsername, ensureUsername, ensureIndex,
} = require('./_usernames');
const { allowedPrefixesFor } = require('./_uploadTargets');
const { verifyGoogleIdToken, googleClientId } = require('./_google');
const { createPasswordToken, findPasswordToken, consumePasswordToken } = require('./_passwordTokens');
const { simplePage, sendPage } = require('./_pages');
const { escapeHtml, sendEmail, renderPasswordReset } = require('./_mailer');
const { ObjectId } = require('./_db');
const {
  checkSignup, signupRateLimited, recordSignup, clientIp, turnstileSiteKey,
  checkPasswordReset, recordPasswordReset,
} = require('./_botGuard');

let googleIndexReady = null;

const RESET_LINK_MINUTES = 60;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * The site a password reset link may point to. Never the request's own Host
 * header: anyone can send a forged one, and the victim's link (and its token)
 * would then lead to the forger's site. APP_URL wins; on Vercel its own
 * hostnames; elsewhere only localhost (development). null = not configured.
 */
function resetLinkOrigin(req) {
  if (process.env.APP_URL) return process.env.APP_URL.replace(/\/+$/, '');
  if (process.env.VERCEL) {
    const host = process.env.VERCEL_ENV === 'production'
      ? process.env.VERCEL_PROJECT_PRODUCTION_URL
      : process.env.VERCEL_BRANCH_URL || process.env.VERCEL_URL;
    return host ? `https://${host}` : null;
  }
  const h = req.headers || {};
  const host = String(h['x-forwarded-host'] || h.host || '').split(',')[0].trim();
  return /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host) ? `http://${host}` : null;
}

module.exports = async function handler(req, res) {
  // Check database configuration
  if (!getMongoUri()) {
    return res.status(503).json({
      error: 'MongoDB is not configured. Set VERCEL_MONGODB_URI in your environment.',
      initialized: false,
    });
  }

  const action = (req.query?.action || req.body?.action || '').toLowerCase();

  try {
    const users = await getCollection('users');

    // 1. STATUS: Checks if platform has an admin initialized and validates token
    if (req.method === 'GET' && (action === 'status' || !action)) {
      const adminCount = await users.countDocuments({ role: 'admin' });
      const currentUser = getUserFromRequest(req);
      let userDetails = null;

      if (currentUser?.id) {
        const doc = await users.findOne(
          { email: currentUser.email.toLowerCase() },
          { projection: { passwordHash: 0 } }
        );
        if (doc) {
          userDetails = {
            id: doc._id.toString(),
            email: doc.email,
            username: await ensureUsername(users, doc),
            name: doc.name || doc.email.split('@')[0],
            role: doc.role || 'user',
            // Drives the "Upload Data" menu item; api/uploads.js re-checks it.
            canUpload: allowedPrefixesFor(doc).length > 0,
            createdAt: doc.createdAt,
          };
        }
      }

      return res.status(200).json({
        initialized: adminCount > 0,
        authenticated: Boolean(userDetails),
        user: userDetails,
        // Public by design (it is in every page that shows the button); null
        // hides "Sign in with Google".
        googleClientId: googleClientId(),
        // Cloudflare Turnstile on the sign-up form (api/_botGuard.js); null = off
        turnstileSiteKey: turnstileSiteKey(),
      });
    }

    // 2. ME: Return current authenticated user profile
    if (req.method === 'GET' && action === 'me') {
      const currentUser = getUserFromRequest(req);
      if (!currentUser) {
        return res.status(401).json({ error: 'Unauthorized: valid token required' });
      }
      const doc = await users.findOne(
        { email: currentUser.email.toLowerCase() },
        { projection: { passwordHash: 0 } }
      );
      if (!doc) {
        return res.status(404).json({ error: 'User account not found' });
      }
      return res.status(200).json({
        user: {
          id: doc._id.toString(),
          email: doc.email,
          username: await ensureUsername(users, doc),
          name: doc.name || doc.email.split('@')[0],
          role: doc.role || 'user',
          createdAt: doc.createdAt,
          lastActiveAt: doc.lastActiveAt,
        },
      });
    }

    // SET-PASSWORD page: where the invitation and forgot-password emails'
    // links land (?action=set-password&t=<token>). The form posts back below.
    if (req.method === 'GET' && action === 'set-password') {
      const record = await findPasswordToken(req.query?.t);
      if (!record) {
        return sendPage(res, 400, simplePage({
          title: 'Link expired or already used',
          bodyHtml: '<p>This link to set your password has expired or was already used. Ask for a new one with <strong>Forgot password?</strong> on the ForestTrace sign-in screen.</p><p><a class="button" href="/?signin=forgot">Get a new link</a></p>',
        }));
      }
      const account = await users.findOne({ _id: new ObjectId(record.userId) }, { projection: { email: 1 } });
      if (!account) return sendPage(res, 404, simplePage({ title: 'Account not found', bodyHtml: '<p>This account no longer exists.</p>' }));
      return sendPage(res, 200, simplePage({
        title: record.purpose === 'reset' ? 'Choose a new password' : 'Choose your password',
        bodyHtml: `<p>For <strong>${escapeHtml(account.email)}</strong>. At least 6 characters.</p>
          <form id="f" novalidate>
            <label for="p1">New password</label><input id="p1" type="password" autocomplete="new-password" minlength="6" required>
            <label for="p2">Repeat password</label><input id="p2" type="password" autocomplete="new-password" minlength="6" required>
            <p class="error" id="err" role="alert"></p>
            <button id="b" type="submit">Set password</button>
          </form>`,
        script: `
          var t = new URLSearchParams(location.search).get('t');
          document.getElementById('f').addEventListener('submit', function (e) {
            e.preventDefault();
            var p1 = document.getElementById('p1').value, p2 = document.getElementById('p2').value;
            var err = document.getElementById('err'), b = document.getElementById('b');
            if (p1.length < 6) { err.textContent = 'Use at least 6 characters.'; return; }
            if (p1 !== p2) { err.textContent = 'The passwords don’t match.'; return; }
            err.textContent = ''; b.disabled = true; b.textContent = 'Saving…';
            fetch('/api/auth?action=set-password', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: t, password: p1 }) })
              .then(function (r) { return r.json().then(function (d) { return { ok: r.ok, d: d }; }); })
              .then(function (x) {
                if (!x.ok) throw new Error(x.d.error || 'Could not set the password.');
                history.replaceState(null, '', location.pathname);
                document.querySelector('main').innerHTML = '<h1>Password set</h1><p>Sign in to ForestTrace with ' + x.d.email.replace(/[<>&]/g, '') + ' and your new password.</p><p><a class="button" href="/">Go to ForestTrace</a></p>';
              })
              .catch(function (e2) { err.textContent = e2.message; b.disabled = false; b.textContent = 'Set password'; });
          });`,
      }));
    }

    if (req.method !== 'POST') {
      return res.status(405).json({ error: 'Method not allowed' });
    }

    // SET-PASSWORD: { token, password } from the page above. Using the link
    // proves the address is theirs, so the email counts as verified.
    if (action === 'set-password') {
      const { token: inviteToken, password: newPassword } = req.body || {};
      if (!newPassword || String(newPassword).length < 6) {
        return res.status(400).json({ error: 'Use at least 6 characters.' });
      }
      const userId = await consumePasswordToken(inviteToken);
      if (!userId) {
        return res.status(400).json({ error: 'This link has expired or was already used. Ask for a new one with “Forgot password?” on the sign-in screen.' });
      }
      const result = await users.findOneAndUpdate(
        { _id: new ObjectId(userId) },
        { $set: { passwordHash: hashPassword(String(newPassword)), emailVerified: true, passwordSetAt: new Date() } },
        { returnDocument: 'after', projection: { email: 1 } },
      );
      const doc = result?.value ?? result;
      if (!doc) return res.status(404).json({ error: 'Account not found.' });
      return res.status(200).json({ success: true, email: doc.email });
    }

    const { email, password, name, username } = req.body || {};
    const normalizedEmail = (email || '').trim().toLowerCase();

    // FORGOT-PASSWORD: { email, turnstileToken, website } emails a one-time
    // link to the set-password page above. The answer is the same whether or
    // not the address has an account, so the form can't be used to find out.
    if (action === 'forgot-password') {
      if (!EMAIL_RE.test(normalizedEmail)) {
        return res.status(400).json({ error: 'Enter the email address you signed up with.' });
      }
      const sent = { success: true, message: 'If an account exists for this address, we’ve emailed it a link to choose a new password.' };
      const blocked = await checkPasswordReset(req, normalizedEmail);
      if (blocked?.silent) return res.status(200).json(sent);
      if (blocked) return res.status(blocked.status).json({ error: blocked.error });

      const appUrl = resetLinkOrigin(req);
      if (!appUrl) {
        console.error('[Auth API] forgot-password: set APP_URL so reset links know which site to point to.');
        return res.status(503).json({ error: 'Password reset is not available right now. Please contact the ForestTrace team.' });
      }

      await recordPasswordReset(req, normalizedEmail);
      const account = await users.findOne(
        { email: normalizedEmail },
        { projection: { email: 1, name: 1, googleSub: 1 } },
      );
      if (account) {
        const { token: resetToken } = await createPasswordToken(account._id, { purpose: 'reset', minutes: RESET_LINK_MINUTES });
        try {
          await sendEmail({
            to: account.email,
            ...renderPasswordReset({
              name: account.name,
              email: account.email,
              resetUrl: `${appUrl}/api/auth?action=set-password&t=${encodeURIComponent(resetToken)}`,
              validMinutes: RESET_LINK_MINUTES,
              appUrl,
              hasGoogle: Boolean(account.googleSub),
            }),
          });
        } catch (err) {
          console.error('[Auth API] forgot-password email failed:', err.message);
          return res.status(502).json({ error: 'We couldn’t send the email just now. Please try again in a few minutes.' });
        }
      }
      return res.status(200).json(sent);
    }

    // 3. BOOTSTRAP-ADMIN: Defines the first admin on initial setup
    if (action === 'bootstrap-admin') {
      const adminExists = await users.findOne({ role: 'admin' });
      if (adminExists) {
        return res.status(403).json({
          error: 'An administrator account already exists. Use the login screen or ask an existing admin for access.',
        });
      }

      if (!normalizedEmail || !password || password.length < 6) {
        return res.status(400).json({ error: 'Valid email and password (minimum 6 characters) required.' });
      }

      const passwordHash = hashPassword(password);
      const displayName = (name || '').trim() || normalizedEmail.split('@')[0];

      const newUser = {
        email: normalizedEmail,
        name: displayName,
        passwordHash,
        role: 'admin',
        createdAt: new Date(),
        lastActiveAt: new Date(),
      };

      const result = await users.insertOne(newUser);
      const userPayload = {
        id: result.insertedId.toString(),
        email: normalizedEmail,
        username: await ensureUsername(users, { ...newUser, _id: result.insertedId }),
        name: displayName,
        role: 'admin',
      };
      const token = createToken(userPayload);

      return res.status(201).json({
        success: true,
        message: 'Initial administrator account created successfully.',
        user: userPayload,
        token,
      });
    }

    // 4. REGISTER: Email + password sign-up. The email is the login name only;
    // it is not verified (no mail provider is configured).
    if (action === 'register') {
      const blocked = await checkSignup(req);
      if (blocked) return res.status(blocked.status).json({ error: blocked.error });
      if (!normalizedEmail || !password || password.length < 6) {
        return res.status(400).json({ error: 'Valid email and password (minimum 6 characters) required.' });
      }

      const usernameError = validateUsername(username);
      if (usernameError) return res.status(400).json({ error: usernameError });
      const normalizedUsername = normalizeUsername(username);

      const existing = await users.findOne({ email: normalizedEmail });
      if (existing) {
        return res.status(409).json({ error: 'An account with this email already exists.' });
      }
      await ensureIndex(users);
      if (await users.findOne({ username: normalizedUsername }, { projection: { _id: 1 } })) {
        return res.status(409).json({ error: 'That username is taken. Please choose another.' });
      }

      const passwordHash = hashPassword(password);
      const displayName = (name || '').trim() || normalizedEmail.split('@')[0];
      const count = await users.countDocuments();
      const role = count === 0 ? 'admin' : 'user';

      const newUser = {
        email: normalizedEmail,
        username: normalizedUsername,
        name: displayName,
        passwordHash,
        role,
        createdAt: new Date(),
        lastActiveAt: new Date(),
      };

      const result = await users.insertOne(newUser);
      await recordSignup(clientIp(req));
      const userPayload = {
        id: result.insertedId.toString(),
        email: normalizedEmail,
        username: normalizedUsername,
        name: displayName,
        role,
      };
      const token = createToken(userPayload);

      return res.status(201).json({
        success: true,
        user: userPayload,
        token,
      });
    }

    // 5. GOOGLE: sign in or sign up with a Google ID token ({ credential }
    // from the Google Identity Services button; see api/_google.js).
    if (action === 'google') {
      let claims;
      try {
        claims = await verifyGoogleIdToken(req.body?.credential, googleClientId());
      } catch (err) {
        return res.status(401).json({ error: err.message });
      }
      const googleEmail = String(claims.email || '').trim().toLowerCase();
      if (!googleEmail || claims.email_verified !== true) {
        return res.status(401).json({ error: 'Your Google account has no verified email address.' });
      }
      googleIndexReady ??= users.createIndex({ googleSub: 1 }, { unique: true, sparse: true }).catch(() => {});
      await googleIndexReady;
      if (!await users.findOne({ role: 'admin' }, { projection: { _id: 1 } })) {
        return res.status(409).json({ error: 'Finish the initial administrator setup before signing in with Google.' });
      }

      let userDoc = await users.findOne({ googleSub: claims.sub })
        || await users.findOne({ email: googleEmail });

      if (!userDoc) {
        // A Google account is a real hurdle for bots, but not a quota: new
        // accounts from one network are capped the same as email sign-ups.
        if (await signupRateLimited(clientIp(req))) {
          return res.status(429).json({ error: 'Too many accounts have been created from your network recently. Please try again later.' });
        }
        const newUser = {
          email: googleEmail,
          name: String(claims.name || '').trim() || googleEmail.split('@')[0],
          googleSub: claims.sub,
          emailVerified: true,
          role: 'user',
          createdAt: new Date(),
          lastActiveAt: new Date(),
        };
        const { insertedId } = await users.insertOne(newUser);
        await recordSignup(clientIp(req));
        userDoc = { ...newUser, _id: insertedId };
      } else {
        const set = { lastActiveAt: new Date(), emailVerified: true };
        const unset = {};
        if (!userDoc.googleSub) {
          set.googleSub = claims.sub;
          set.googleLinkedAt = new Date();
          // Sign-up never verified emails, so anyone could have registered
          // this address with a password before its owner arrived. Google has
          // now proven ownership; a password set by a stranger must not keep
          // working (the same rule Firebase applies). Accounts an admin made
          // (create-user.js), admin accounts, and passwords chosen through an
          // emailed link (passwordSetAt: the owner chose it) are kept.
          if (userDoc.passwordHash && !userDoc.createdBy && !userDoc.passwordSetAt && userDoc.role !== 'admin') {
            unset.passwordHash = '';
          }
        }
        await users.updateOne({ _id: userDoc._id }, { $set: set, ...(Object.keys(unset).length ? { $unset: unset } : {}) });
      }

      const userPayload = {
        id: userDoc._id.toString(),
        email: userDoc.email,
        username: await ensureUsername(users, userDoc),
        name: userDoc.name || userDoc.email.split('@')[0],
        role: userDoc.role || 'user',
      };
      return res.status(200).json({
        success: true,
        user: { ...userPayload, canUpload: allowedPrefixesFor(userDoc).length > 0 },
        token: createToken(userPayload),
      });
    }

    // 6. LOGIN: Email + password
    if (action === 'login') {
      if (!normalizedEmail || !password) {
        return res.status(400).json({ error: 'Email and password are required.' });
      }

      const userDoc = await users.findOne({ email: normalizedEmail });

      if (userDoc && !userDoc.passwordHash && userDoc.googleSub) {
        return res.status(401).json({ error: 'This account signs in with Google. Use “Continue with Google” above.' });
      }
      if (userDoc && !userDoc.passwordHash) {
        return res.status(401).json({ error: 'This account has no password yet. Use “Forgot password?” below to get a link to choose one.' });
      }
      if (!userDoc || !userDoc.passwordHash || !verifyPassword(password, userDoc.passwordHash)) {
        return res.status(401).json({ error: 'Invalid email or password.' });
      }

      await users.updateOne(
        { _id: userDoc._id },
        { $set: { lastActiveAt: new Date() } }
      );

      const userPayload = {
        id: userDoc._id.toString(),
        email: userDoc.email,
        username: await ensureUsername(users, userDoc),
        name: userDoc.name || userDoc.email.split('@')[0],
        role: userDoc.role || 'user',
      };
      const token = createToken(userPayload);

      return res.status(200).json({
        success: true,
        // canUpload stays out of the token: access is re-read on each upload.
        user: { ...userPayload, canUpload: allowedPrefixesFor(userDoc).length > 0 },
        token,
      });
    }

    return res.status(400).json({ error: `Unknown action: ${action}` });
  } catch (err) {
    console.error('[Auth API Error]', err);
    return res.status(500).json({ error: err.message || 'Authentication service error' });
  }
};
