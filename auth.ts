import NextAuth from "next-auth";
import type { NextAuthOptions } from "next-auth";
import CredentialsProvider from "next-auth/providers/credentials";

// Get the correct API URL based on environment
const getApiUrl = () => {
  const env = process.env.NEXT_PUBLIC_ENV || "local";
  
  switch (env) {
    case "production":
      return process.env.PROD_API_URL;
    case "development":
      return process.env.DEV_API_URL;
    default:
      return process.env.NEXT_PUBLIC_API_URL;
  }
};

export const authOptions: NextAuthOptions = {
  providers: [
    CredentialsProvider({
      name: "EassyLife",
      credentials: {
        email: { label: "Email", type: "email" },
        password: { label: "Password", type: "password" },
        serviceProviderId: { label: "Service Provider ID", type: "text" },
      },
      async authorize(credentials) {
        if (!credentials?.email || !credentials?.password) {
          throw new Error("Email and password are required");
        }

        try {
          const apiUrl = getApiUrl();
          const response = await fetch(`${apiUrl}login-sp`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              email: credentials.email,
              password: credentials.password,
              serviceProviderId: credentials.serviceProviderId || null,
            }),
          });

          const data = await response.json();

          if (!response.ok || !data.status) {
            throw new Error(data.message || "Authentication failed");
          }

          return {
            id: data.data?.user?.id || data.id,
            email: credentials.email,
            name: data.data?.user?.name || credentials.email,
            phone: data.data?.user?.phone || "",
            serviceProviderId: data.data?.user?.sp_id || "",
            token: data.token,
          };
        } catch (error) {
          const errorMessage = error instanceof Error ? error.message : "Authentication failed";
          console.error("[NextAuth] Auth error:", errorMessage);
          throw new Error(errorMessage);
        }
      },
    }),
  ],
  pages: {
    signIn: "/login",
    error: "/login",
  },
  callbacks: {
    async jwt({ token, user, account }: any) {
      if (user) {
        token.id = user.id;
        token.email = user.email;
        token.name = user.name;
        token.phone = user.phone;
        token.serviceProviderId = user.serviceProviderId;
        token.token = user.token;
        // Set expiration to 2 hours from now (7200 seconds)
        token.exp = Math.floor(Date.now() / 1000) + 7200;
      }
      return token;
    },
    async session({ session, token }: any) {
      if (session.user) {
        session.user.id = token.id as string;
        session.user.email = token.email as string;
        session.user.name = token.name as string;
        session.user.phone = token.phone as string;
        session.user.serviceProviderId = token.serviceProviderId as string;
      }
      return session;
    },
  },
  // Session expires in 2 hours
  session: {
    maxAge: 7200, // 2 hours in seconds
    updateAge: 3600, // Re-validate every 1 hour
  },
  secret: process.env.NEXTAUTH_SECRET,
  debug: process.env.NODE_ENV === "development",
};

export default NextAuth(authOptions);
