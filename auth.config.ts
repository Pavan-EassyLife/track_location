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

export const authConfig: NextAuthOptions = {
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

          if (!response.ok) {
            throw new Error("Authentication failed");
          }

          const data = await response.json();

          // Return user data if authentication succeeds
          return {
            id: data.id || data.userId,
            email: data.email,
            name: data.name,
            serviceProviderId: data.serviceProviderId,
            token: data.token,
          };
        } catch (error) {
          console.error("Auth error:", error);
          throw new Error("Authentication failed");
        }
      },
    }),
  ],
  pages: {
    signIn: "/login",
  },
  callbacks: {
    async jwt({ token, user }: any) {
      if (user) {
        token.id = user.id;
        token.serviceProviderId = user.serviceProviderId;
        token.token = user.token;
      }
      return token;
    },
    async session({ session, token }: any) {
      if (session.user) {
        session.user.id = token.id as string;
        session.user.serviceProviderId = token.serviceProviderId as string;
      }
      return session;
    },
  },
  secret: process.env.NEXTAUTH_SECRET,
};
