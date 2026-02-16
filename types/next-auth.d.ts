import type { DefaultSession } from "next-auth";

declare module "next-auth" {
  interface Session {
    user: {
      id?: string;
      phone?: string;
      name?: string;
      serviceProviderId?: string;
    } & DefaultSession["user"];
  }

  interface User {
    id?: string;
    phone?: string;
    name?: string;
    serviceProviderId?: string;
    token?: string;
  }
}

declare module "next-auth/jwt" {
  interface JWT {
    id?: string;
    phone?: string;
    name?: string;
    serviceProviderId?: string;
    token?: string;
  }
}
