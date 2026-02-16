"use client";

import { useSession } from "next-auth/react";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";

export default function HomePage() {
  const { data: session, status } = useSession();
  const router = useRouter();
  const [isReady, setIsReady] = useState(false);

  useEffect(() => {
    if (status === "loading") return;
    
    setIsReady(true);

    // Small delay to ensure router is ready
    const timer = setTimeout(() => {
      if (session) {
        router.push("/track");
      } else {
        router.push("/login");
      }
    }, 100);

    return () => clearTimeout(timer);
  }, [session, status, router]);

  if (!isReady || status === "loading") {
    return (
      <div className="flex items-center justify-center min-h-screen bg-gray-50">
        <div className="text-center">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-indigo-600 mx-auto mb-4"></div>
          <h1 className="text-2xl font-semibold text-gray-900">Loading...</h1>
        </div>
      </div>
    );
  }

  return null;
}
