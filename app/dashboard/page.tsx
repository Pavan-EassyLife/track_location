"use client";

import { useSession, signOut } from "next-auth/react";
import { useRouter } from "next/navigation";
import { useEffect } from "react";

export default function DashboardPage() {
  const { data: session, status } = useSession();
  const router = useRouter();

  useEffect(() => {
    // Redirect to login if not authenticated
    if (status === "unauthenticated") {
      router.push("/login");
    }
  }, [status, router]);

  if (status === "loading") {
    return <div>Loading...</div>;
  }

  const handleLogout = async () => {
    await signOut({ redirect: true, callbackUrl: "/login" });
  };

  return (
    <div className="min-h-screen bg-gray-50">
      <nav className="bg-white shadow-sm">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex justify-between h-16">
            <div className="flex items-center">
              <h1 className="text-2xl font-bold text-gray-900">Dashboard</h1>
            </div>
            <div className="flex items-center">
              <button
                onClick={handleLogout}
                className="bg-red-600 hover:bg-red-700 text-white px-4 py-2 rounded"
              >
                Logout
              </button>
            </div>
          </div>
        </div>
      </nav>

      <main className="max-w-7xl mx-auto py-6 sm:px-6 lg:px-8">
        <div className="px-4 py-6 sm:px-0">
          <div className="bg-white rounded-lg shadow-lg p-6">
            <h2 className="text-2xl font-semibold mb-6">Welcome, {session?.user?.name || session?.user?.email}</h2>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <div className="bg-gray-50 p-4 rounded">
                <h3 className="font-semibold mb-3 text-lg">Account Information</h3>
                <ul className="space-y-3 text-sm">
                  <li className="flex justify-between items-center">
                    <strong>Email:</strong> 
                    <span className="text-gray-600">{session?.user?.email}</span>
                  </li>
                  {session?.user?.name && (
                    <li className="flex justify-between items-center">
                      <strong>Name:</strong> 
                      <span className="text-gray-600">{session.user.name}</span>
                    </li>
                  )}
                  {session?.user?.phone && (
                    <li className="flex justify-between items-center">
                      <strong>Phone:</strong> 
                      <span className="text-gray-600">{session.user.phone}</span>
                    </li>
                  )}
                </ul>
              </div>
              <div className="bg-gray-50 p-4 rounded">
                <h3 className="font-semibold mb-3 text-lg">Provider Information</h3>
                <ul className="space-y-3 text-sm">
                  {session?.user?.serviceProviderId && (
                    <li className="flex justify-between items-center">
                      <strong>Service Provider ID:</strong> 
                      <span className="text-gray-600">{session.user.serviceProviderId}</span>
                    </li>
                  )}
                  <li className="flex justify-between items-center">
                    <strong>Environment:</strong> 
                    <span className="text-gray-600">{process.env.NEXT_PUBLIC_ENV || "local"}</span>
                  </li>
                </ul>
              </div>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
