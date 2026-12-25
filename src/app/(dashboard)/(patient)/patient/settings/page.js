'use client';

import { useState, useEffect } from 'react';
import Link from 'next/link';
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
  CardFooter,
  Button,
  Input,
  PasswordInput,
} from '@/components/ui';
import {
  User,
  Mail,
  Phone,
  Calendar,
  MapPin,
  Bell,
  ShieldCheck,
  Camera,
  Trash2,
  Save,
  X,
  CreditCard,
  Loader2,
} from 'lucide-react';
import { toast } from 'sonner';

export default function PatientSettingsPage() {
  const [isLoading, setIsLoading] = useState(false);
  const [isFetching, setIsFetching] = useState(true);
  const [profileImage, setProfileImage] = useState(null);

  // Form states
  const [personalInfo, setPersonalInfo] = useState({
    firstName: '',
    lastName: '',
    email: '',
    phone: '',
    dob: '',
    gender: '',
  });

  // Fetch profile data on mount
  useEffect(() => {
    const fetchProfile = async () => {
      try {
        const [profileRes, settingsRes] = await Promise.all([
          fetch('/api/patients/profile'),
          fetch('/api/patient/settings'),
        ]);

        if (profileRes.ok) {
          const data = await profileRes.json();
          if (data.success) {
            setPersonalInfo({
              firstName: data.data.firstName || '',
              lastName: data.data.lastName || '',
              email: data.data.email || '',
              phone: data.data.phone || '',
              dob: data.data.dateOfBirth ? data.data.dateOfBirth.split('T')[0] : '',
              gender: data.data.gender || '',
            });
            if (data.data.avatar) {
              setProfileImage(data.data.avatar);
            }
          }
        }

        if (settingsRes.ok) {
          const settingsData = await settingsRes.json();
          if (settingsData.success && settingsData.settings?.preferences?.notifications) {
            setNotifications({
              email: Boolean(settingsData.settings.preferences.notifications.email),
              sms: Boolean(settingsData.settings.preferences.notifications.sms),
            });
          }
        }
      } catch (error) {
        console.warn('Settings fetch failed:', error.message);
      } finally {
        setIsFetching(false);
      }
    };

    fetchProfile();
  }, []);

  const [notifications, setNotifications] = useState({
    email: true,
    sms: false,
  });

  const [security, setSecurity] = useState({
    currentPassword: '',
    newPassword: '',
    confirmPassword: '',
  });

  const handlePersonalInfoChange = (e) => {
    const { name, value } = e.target;
    setPersonalInfo((prev) => ({ ...prev, [name]: value }));
  };

  const handleNotificationChange = (name) => {
    setNotifications((prev) => ({ ...prev, [name]: !prev[name] }));
  };

  const handleSecurityChange = (e) => {
    const { name, value } = e.target;
    setSecurity((prev) => ({ ...prev, [name]: value }));
  };

  const handleSavePersonalInfo = async (e) => {
    e.preventDefault();
    setIsLoading(true);

    try {
      const response = await fetch('/api/patients/profile', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          firstName: personalInfo.firstName,
          lastName: personalInfo.lastName,
          phone: personalInfo.phone,
          gender: personalInfo.gender || null,
          dateOfBirth: personalInfo.dob || null,
          avatar: profileImage,
        }),
      });

      const data = await response.json();

      if (data.success) {
        toast.success('Personal information updated successfully');
        // Sync with global auth store
        try {
          const { useAuthStore } = await import('@/store');
          useAuthStore.getState().updateUser({
            firstName: personalInfo.firstName,
            lastName: personalInfo.lastName,
            avatar: profileImage,
          });
        } catch (err) {
          console.error('Failed to sync auth store:', err);
        }
      } else {
        toast.error(data.error || 'Failed to update profile');
      }
    } catch (error) {
      console.error('Error updating profile:', error);
      toast.error('Error updating profile. Please try again.');
    } finally {
      setIsLoading(false);
    }
  };

  const handleSaveSecurity = async (e) => {
    e.preventDefault();
    if (!security.currentPassword || !security.newPassword || !security.confirmPassword) {
      toast.error('Please fill in all password fields');
      return;
    }
    if (security.newPassword !== security.confirmPassword) {
      toast.error('New passwords do not match');
      return;
    }
    setIsLoading(true);
    try {
      const response = await fetch('/api/patient/settings/password', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          currentPassword: security.currentPassword,
          newPassword: security.newPassword,
        }),
      });
      const data = await response.json();
      if (!response.ok || !data.success) {
        toast.error(data.error || 'Failed to update password');
        return;
      }
      toast.success('Password changed successfully');
      setSecurity({ currentPassword: '', newPassword: '', confirmPassword: '' });
    } catch (error) {
      console.error('Error updating password:', error);
      toast.error('Failed to update password. Please try again.');
    } finally {
      setIsLoading(false);
    }
  };

  const handleSavePreferences = async () => {
    setIsLoading(true);
    try {
      const response = await fetch('/api/patient/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          preferences: {
            notifications: {
              email: notifications.email,
              sms: notifications.sms,
            },
          },
        }),
      });
      const data = await response.json();
      if (!response.ok || !data.success) {
        toast.error(data.error || 'Failed to save preferences');
        return;
      }
      toast.success('Preferences saved');
    } catch (error) {
      console.error('Error saving preferences:', error);
      toast.error('Failed to save preferences');
    } finally {
      setIsLoading(false);
    }
  };

  const handleImageUpload = (e) => {
    const file = e.target.files[0];
    if (file) {
      const reader = new FileReader();
      reader.onloadend = () => {
        setProfileImage(reader.result);
        toast.success('Profile picture updated');
      };
      reader.readAsDataURL(file);
    }
  };

  const removeImage = () => {
    setProfileImage(null);
    toast.success('Profile picture removed');
  };

  // Show loading state while fetching profile
  if (isFetching) {
    return (
      <div className="flex h-[60vh] items-center justify-center">
        <div className="flex flex-col items-center gap-4">
          <Loader2 className="text-primary h-8 w-8 animate-spin" />
          <p className="text-muted-foreground">Loading your profile...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="animate-fade-in mx-auto max-w-5xl space-y-8 pb-10">
      {/* Header Section */}
      <div className="flex flex-col gap-2">
        <h1 className="text-3xl font-bold tracking-tight md:text-4xl">Settings</h1>
        <p className="text-muted-foreground text-lg">
          Manage your account preferences and personal information.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-8 lg:grid-cols-3">
        {/* Left Column: Profile & Main Form */}
        <div className="space-y-8 lg:col-span-2">
          {/* Profile Picture Section */}
          <Card className="from-card via-card to-primary/5 ring-border/50 overflow-hidden border-none bg-gradient-to-br shadow-xl ring-1">
            <CardContent className="pt-8">
              <div className="flex flex-col items-center gap-8 md:flex-row">
                <div className="group relative">
                  <div className="border-background bg-accent group-hover:ring-primary/20 h-32 w-32 overflow-hidden rounded-full border-4 shadow-2xl transition-all duration-300 group-hover:scale-105 group-hover:ring-4">
                    {profileImage ? (
                      <img
                        src={profileImage}
                        alt="Profile"
                        className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-110"
                      />
                    ) : (
                      <div className="from-primary/10 to-primary/30 flex h-full w-full items-center justify-center bg-gradient-to-tr">
                        <User className="text-primary h-16 w-16" />
                      </div>
                    )}
                  </div>
                  <label
                    htmlFor="profile-upload"
                    className="bg-primary text-primary-foreground hover:bg-primary/90 absolute right-1 bottom-1 cursor-pointer rounded-full p-2.5 shadow-lg transition-all hover:scale-110 active:scale-95"
                    title="Upload photo"
                  >
                    <Camera size={18} />
                    <input
                      id="profile-upload"
                      type="file"
                      className="hidden"
                      accept="image/*"
                      onChange={handleImageUpload}
                    />
                  </label>
                </div>

                <div className="flex-1 space-y-3 text-center md:text-left">
                  <h3 className="text-2xl font-bold">Profile Picture</h3>
                  <p className="text-muted-foreground max-w-md text-sm leading-relaxed">
                    Upload a high-quality image. This picture will be visible to your
                    healthcare providers to help with identification.
                  </p>
                  <div className="flex flex-wrap justify-center gap-3 pt-2 md:justify-start">
                    <Button
                      variant="primary"
                      size="sm"
                      className="shadow-md"
                      onClick={() => document.getElementById('profile-upload').click()}
                    >
                      <Camera className="mr-2 h-4 w-4" />
                      Update Photo
                    </Button>
                    {profileImage && (
                      <Button
                        variant="ghost"
                        size="sm"
                        className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                        onClick={removeImage}
                      >
                        <Trash2 className="mr-2 h-4 w-4" />
                        Remove
                      </Button>
                    )}
                  </div>
                </div>
              </div>
            </CardContent>
          </Card>

          {/* Personal Information */}
          <Card className="ring-border/50 shadow-lg ring-1">
            <CardHeader className="bg-muted/30 border-b pb-4">
              <div className="flex items-center gap-3">
                <div className="bg-primary/10 text-primary flex h-8 w-8 items-center justify-center rounded-lg">
                  <User size={18} />
                </div>
                <div>
                  <CardTitle className="text-xl">Personal Information</CardTitle>
                  <CardDescription>
                    Your contact and profile data used across the platform.
                  </CardDescription>
                </div>
              </div>
            </CardHeader>
            <CardContent className="pt-6">
              <form onSubmit={handleSavePersonalInfo} className="space-y-6">
                <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
                  <div className="space-y-2">
                    <label className="text-foreground/80 text-sm font-semibold">
                      First Name
                    </label>
                    <Input
                      name="firstName"
                      value={personalInfo.firstName}
                      onChange={handlePersonalInfoChange}
                      placeholder="e.g. John"
                      className="bg-muted/20"
                    />
                  </div>
                  <div className="space-y-2">
                    <label className="text-foreground/80 text-sm font-semibold">
                      Last Name
                    </label>
                    <Input
                      name="lastName"
                      value={personalInfo.lastName}
                      onChange={handlePersonalInfoChange}
                      placeholder="e.g. Doe"
                      className="bg-muted/20"
                    />
                  </div>
                </div>

                <div className="space-y-2">
                  <label className="text-foreground/80 text-sm font-semibold">
                    Email Address
                  </label>
                  <div className="group relative">
                    <Mail className="text-muted-foreground group-focus-within:text-primary absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 transition-colors" />
                    <Input
                      name="email"
                      type="email"
                      value={personalInfo.email}
                      onChange={handlePersonalInfoChange}
                      className="border-input bg-muted/20 pl-10"
                      placeholder="john.doe@example.com"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
                  <div className="space-y-2">
                    <label className="text-foreground/80 text-sm font-semibold">
                      Phone Number
                    </label>
                    <div className="group relative">
                      <Phone className="text-muted-foreground group-focus-within:text-primary absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 transition-colors" />
                      <Input
                        name="phone"
                        value={personalInfo.phone}
                        onChange={handlePersonalInfoChange}
                        className="bg-muted/20 pl-10"
                        placeholder="+234 801 234 5678"
                      />
                    </div>
                  </div>
                  <div className="space-y-2">
                    <label className="text-foreground/80 text-sm font-semibold">
                      Date of Birth
                    </label>
                    <div className="group relative">
                      <Calendar className="text-muted-foreground group-focus-within:text-primary absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 transition-colors" />
                      <Input
                        name="dob"
                        type="date"
                        value={personalInfo.dob}
                        onChange={handlePersonalInfoChange}
                        className="bg-muted/20 pl-10"
                      />
                    </div>
                  </div>
                </div>

                <div className="space-y-2">
                  <label className="text-foreground/80 text-sm font-semibold">
                    Gender
                  </label>
                  <div className="group relative">
                    <User className="text-muted-foreground group-focus-within:text-primary absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 transition-colors" />
                    <select
                      name="gender"
                      value={personalInfo.gender}
                      onChange={handlePersonalInfoChange}
                      className="border-input bg-muted/20 placeholder:text-muted-foreground focus-visible:ring-ring flex h-10 w-full cursor-pointer appearance-none rounded-lg border px-3 py-2 pl-10 text-sm transition-all focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <option value="">Select gender</option>
                      <option value="male">Male</option>
                      <option value="female">Female</option>
                      <option value="other">Other</option>
                      <option value="prefer_not_to_say">Prefer not to say</option>
                    </select>
                  </div>
                </div>

                <div className="flex items-center justify-end gap-3 pt-4">
                  <Button
                    type="button"
                    variant="ghost"
                    className="hover:bg-muted text-muted-foreground font-normal"
                  >
                    <X className="mr-2 h-4 w-4" />
                    Cancel
                  </Button>
                  <Button type="submit" className="px-8 shadow-md" loading={isLoading}>
                    <Save className="mr-2 h-4 w-4" />
                    Save Changes
                  </Button>
                </div>
              </form>
            </CardContent>
          </Card>
        </div>

        {/* Right Column: Security & Preferences */}
        <div className="space-y-8">
          {/* Security Settings */}
          <Card className="ring-border/50 shadow-lg ring-1">
            <CardHeader className="bg-muted/30 border-b pb-4">
              <div className="flex items-center gap-3">
                <div className="bg-primary/10 text-primary flex h-8 w-8 items-center justify-center rounded-lg">
                  <ShieldCheck size={18} />
                </div>
                <CardTitle className="text-lg">Security</CardTitle>
              </div>
            </CardHeader>
            <CardContent className="pt-6">
              <form onSubmit={handleSaveSecurity} className="space-y-5">
                <div className="space-y-2">
                  <label className="text-muted-foreground text-xs font-bold tracking-wider uppercase">
                    Current Password
                  </label>
                  <PasswordInput
                    name="currentPassword"
                    value={security.currentPassword}
                    onChange={handleSecurityChange}
                    placeholder="••••••••"
                    className="bg-muted/10 font-mono"
                  />
                </div>
                <div className="space-y-2">
                  <label className="text-muted-foreground text-xs font-bold tracking-wider uppercase">
                    New Password
                  </label>
                  <PasswordInput
                    name="newPassword"
                    value={security.newPassword}
                    onChange={handleSecurityChange}
                    placeholder="••••••••"
                    className="bg-muted/10 font-mono"
                  />
                </div>
                <div className="space-y-2">
                  <label className="text-muted-foreground text-xs font-bold tracking-wider uppercase">
                    Confirm Password
                  </label>
                  <PasswordInput
                    name="confirmPassword"
                    value={security.confirmPassword}
                    onChange={handleSecurityChange}
                    placeholder="••••••••"
                    className="bg-muted/10 font-mono"
                  />
                </div>
                <Button
                  type="submit"
                  variant="secondary"
                  className="w-full shadow-sm"
                  loading={isLoading}
                >
                  Change Password
                </Button>
              </form>
            </CardContent>
          </Card>

          {/* Notification Preferences */}
          <Card className="ring-border/50 overflow-hidden shadow-lg ring-1">
            <CardHeader className="bg-muted/30 border-b pb-4">
              <div className="flex items-center gap-3">
                <div className="bg-primary/10 text-primary flex h-8 w-8 items-center justify-center rounded-lg">
                  <Bell size={18} />
                </div>
                <CardTitle className="text-lg">Notifications</CardTitle>
              </div>
            </CardHeader>
            <CardContent className="space-y-4 pt-6">
              <div
                className="group bg-card hover:border-primary/30 hover:bg-accent/50 flex cursor-pointer items-center justify-between rounded-xl border p-4 transition-all"
                onClick={() => handleNotificationChange('email')}
              >
                <div className="space-y-1">
                  <p className="text-sm font-semibold">Email Alerts</p>
                  <p className="text-muted-foreground text-xs">
                    Receive updates via email
                  </p>
                </div>
                <div
                  className={`h-6 w-11 rounded-full p-1 transition-colors duration-200 ease-in-out ${notifications.email ? 'bg-primary' : 'bg-muted'}`}
                >
                  <div
                    className={`h-4 w-4 rounded-full bg-white shadow-sm transition-transform duration-200 ease-in-out ${notifications.email ? 'translate-x-5' : 'translate-x-0'}`}
                  />
                </div>
              </div>

              <div
                className="group bg-card hover:border-primary/30 hover:bg-accent/50 flex cursor-pointer items-center justify-between rounded-xl border p-4 transition-all"
                onClick={() => handleNotificationChange('sms')}
              >
                <div className="space-y-1">
                  <p className="text-sm font-semibold">SMS Alerts</p>
                  <p className="text-muted-foreground text-xs">Urgent updates via text</p>
                </div>
                <div
                  className={`h-6 w-11 rounded-full p-1 transition-colors duration-200 ease-in-out ${notifications.sms ? 'bg-primary' : 'bg-muted'}`}
                >
                  <div
                    className={`h-4 w-4 rounded-full bg-white shadow-sm transition-transform duration-200 ease-in-out ${notifications.sms ? 'translate-x-5' : 'translate-x-0'}`}
                  />
                </div>
              </div>
            </CardContent>
            <CardFooter className="bg-muted/10 border-t pt-4">
              <Button
                variant="ghost"
                className="text-primary hover:bg-primary/5 hover:text-primary w-full"
                size="sm"
                disabled={isLoading}
                onClick={handleSavePreferences}
              >
                Apply Preferences
              </Button>
            </CardFooter>
          </Card>

          {/* Quick Help */}
          <div className="from-primary to-primary/80 text-primary-foreground rounded-2xl bg-gradient-to-br p-6 shadow-xl">
            <div className="mb-4 flex h-10 w-10 items-center justify-center rounded-full bg-white/20">
              <ShieldCheck size={20} className="text-white" />
            </div>
            <h4 className="mb-2 text-lg font-bold">Account Protection</h4>
            <p className="text-primary-foreground/80 mb-4 text-sm leading-relaxed">
              Your assessment data is protected by authenticated sessions, HTTPS transit
              encryption, and role-based access controls.
            </p>
            <Link
              href="/patient/settings/privacy"
              className="text-xs font-bold tracking-tighter uppercase transition-all hover:underline"
            >
              Manage privacy & data
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
