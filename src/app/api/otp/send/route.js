import { NextResponse } from 'next/server';
import { otpService } from '@/services/otpService';
import encryptPassword from '@/lib/encryptPassword';
import connectDB from '@/lib/db/connect';
import User from '@/models/User';
import AdminSettings from '@/models/AdminSettings';
import { consumeRateLimit } from '@/models/RateLimit';

export async function POST(req) {
  try {
    const { email, firstName, lastName, password } = await req.json();

    const normalizedEmail = typeof email === 'string' ? email.toLowerCase().trim() : '';
    if (!normalizedEmail || !/^\S+@\S+\.\S+$/.test(normalizedEmail)) {
      return NextResponse.json({ error: 'Valid email is required' }, { status: 400 });
    }

    await connectDB();

    // Durable DB-backed rate limiting: 1 request per 60 seconds per normalized email
    const { limited } = await consumeRateLimit(`otp-send:${normalizedEmail}`, 60000);
    if (limited) {
      return NextResponse.json(
        { error: 'Please wait before requesting another OTP.' },
        { status: 429 }
      );
    }

    let registrationData = null;
    if (firstName && lastName && password) {
      const settings = await AdminSettings.getSettings();
      if (settings?.system?.allowPatientSignup === false) {
        return NextResponse.json(
          { error: 'Patient registration is currently disabled by administrator.' },
          { status: 403 }
        );
      }

      // Check if user already exists before allowing registration OTP
      const existingUser = await User.findOne({ email: normalizedEmail }).select('_id');
      if (existingUser) {
        return NextResponse.json(
          { error: 'An account with this email already exists.' },
          { status: 400 }
        );
      }

      const passwordHash = await encryptPassword(password);
      registrationData = {
        firstName: String(firstName).trim(),
        lastName: String(lastName).trim(),
        password_hash: passwordHash,
      };
    }

    await otpService.sendOtp(normalizedEmail, registrationData);

    return NextResponse.json({ success: true, message: 'OTP sent successfully' });
  } catch (error) {
    console.error('OTP Send Error:', error);
    return NextResponse.json({ error: 'Failed to send OTP' }, { status: 500 });
  }
}
