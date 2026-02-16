import { getServerSession } from "next-auth";
import { authOptions } from "@/auth";
import { NextResponse } from "next/server";

export async function GET() {
  try {
    const session = await getServerSession(authOptions);
    return NextResponse.json(
      { 
        status: "ok",
        session: session ? { ...session, user: { email: session.user?.email } } : null,
      },
      { status: 200 }
    );
  } catch (error) {
    console.error("[/api/session] Error:", error);
    return NextResponse.json(
      { 
        status: "error",
        message: error instanceof Error ? error.message : "Unknown error",
      },
      { status: 500 }
    );
  }
}
