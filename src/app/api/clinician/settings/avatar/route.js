import { auth } from '@/auth';
import connectDB from '@/lib/db/connect';
import User, { ROLES } from '@/models/User';
import { uploadFile } from '@/lib/cloudinary';
import { NextResponse } from 'next/server';

const MAX_AVATAR_BYTES = 5 * 1024 * 1024;
const ALLOWED_AVATAR_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

export async function POST(req) {
  try {
    const session = await auth();
    if (!session || session.user.role !== ROLES.CLINICIAN) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const formData = await req.formData();
    const file = formData.get('file');

    if (!file || typeof file.arrayBuffer !== 'function') {
      return NextResponse.json({ error: 'No valid file provided' }, { status: 400 });
    }

    if (typeof file.size === 'number' && file.size > MAX_AVATAR_BYTES) {
      return NextResponse.json(
        { error: 'Image exceeds the 5 MB limit' },
        { status: 413 }
      );
    }

    if (!file.type || !ALLOWED_AVATAR_MIME_TYPES.has(file.type)) {
      return NextResponse.json(
        { error: `Unsupported image type: ${file.type || 'unknown'}` },
        { status: 415 }
      );
    }

    const arrayBuffer = await file.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);

    if (buffer.length > MAX_AVATAR_BYTES) {
      return NextResponse.json(
        { error: 'Image exceeds the 5 MB limit' },
        { status: 413 }
      );
    }

    const uploadResult = await uploadFile(buffer, {
      preset: 'avatar',
      customOptions: {
        folder: `cdss/avatars/${session.user.id}`, // Organize by user
      },
    });

    if (!uploadResult.success) {
      return NextResponse.json(
        { error: 'Image upload failed', details: uploadResult.error },
        { status: 500 }
      );
    }

    await connectDB();

    const user = await User.findByIdAndUpdate(
      session.user.id,
      { $set: { avatar: uploadResult.url } },
      { new: true }
    );

    return NextResponse.json({ avatarUrl: user.avatar });
  } catch (error) {
    console.error('Error uploading avatar:', error);
    return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
  }
}
