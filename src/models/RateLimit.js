import mongoose from 'mongoose';

const RateLimitSchema = new mongoose.Schema({
  key: {
    type: String,
    required: true,
    unique: true,
  },
  expiresAt: {
    type: Date,
    required: true,
  },
});

RateLimitSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

const RateLimit =
  mongoose.models.RateLimit || mongoose.model('RateLimit', RateLimitSchema);

/**
 * Durable MongoDB-backed fixed-window cooldown check (1 request per windowMs per key).
 * Returns { limited: boolean }.
 */
export async function consumeRateLimit(key, windowMs = 60000) {
  const now = new Date();
  const nextExpiry = new Date(now.getTime() + windowMs);

  // Atomically refresh if an existing record has already expired
  const updated = await RateLimit.findOneAndUpdate(
    { key, expiresAt: { $lte: now } },
    { $set: { expiresAt: nextExpiry } },
    { new: true }
  );
  if (updated) {
    return { limited: false };
  }

  // Check whether an active window currently blocks this key
  const active = await RateLimit.findOne({ key }).select('expiresAt').lean();
  if (active && new Date(active.expiresAt) > now) {
    return { limited: true };
  }

  // Insert a new cooldown window; duplicate key means a concurrent request won
  try {
    await RateLimit.create({ key, expiresAt: nextExpiry });
    return { limited: false };
  } catch (err) {
    if (err?.code === 11000) {
      return { limited: true };
    }
    throw err;
  }
}

export default RateLimit;
