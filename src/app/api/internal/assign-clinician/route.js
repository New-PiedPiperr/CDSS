import { NextResponse } from 'next/server';
import { timingSafeEqual } from 'crypto';
import connectDB from '@/lib/db/connect';
import User from '@/models/User';

// Temporary internal route to assign a clinician role by email.
// Guarded by AUTH_SECRET header. Remove after use.
export async function POST(request) {
  const secret = process.env.AUTH_SECRET || '';
  const given = request.headers.get('x-cdss-internal') || '';
  const a = Buffer.from(given);
  const b = Buffer.from(secret);
  if (!secret || a.length !== b.length || !timingSafeEqual(a, b)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const { email } = await request.json().catch(() => ({}));
  if (!email || typeof email !== 'string') {
    return NextResponse.json({ error: 'email required' }, { status: 400 });
  }
  await connectDB();
  const user = await User.findOne({ email: email.toLowerCase().trim() });
  if (!user) return NextResponse.json({ error: 'User not found' }, { status: 404 });
  const before = user.role;
  user.role = 'CLINICIAN';
  user.isActive = true;
  user.isVerified = true;
  user.professional = { ...(user.professional?.toObject?.() || user.professional || {}), verified: true };
  await user.save();
  return NextResponse.json({
    ok: true,
    email: user.email,
    name: `${user.firstName} ${user.lastName}`,
    before,
    role: user.role,
    isVerified: user.isVerified,
  });
}
