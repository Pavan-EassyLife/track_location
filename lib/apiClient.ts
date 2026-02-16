import axios from "axios";

// Flag to prevent simultaneous authentication requests
let isAuthenticating = false;

// Get the correct API URL based on environment
const getApiUrl = (): string => {
  const env = process.env.NEXT_PUBLIC_ENV || "local";
  
  switch (env) {
    case "production":
      return process.env.NEXT_PUBLIC_PROD_API_URL || "https://app.eassylife.in/provider/";
    case "development":
      return process.env.NEXT_PUBLIC_DEV_API_URL || "https://dev.eassylife.in/provider/";
    default:
      return process.env.NEXT_PUBLIC_API_URL || "http://localhost:5001/provider/";
  }
};

// Create axios instance
const apiClient = axios.create({
  baseURL: getApiUrl(),
  timeout: 10000,
  headers: {
    "Content-Type": "application/json",
  },
});

// Authentication API client
export const authApi = {
  /**
   * Login with email and password
   * Flag prevents simultaneous login attempts
   */
  async loginWithCredentials(credentials: {
    email: string;
    password: string;
    serviceProviderId?: string;
  }) {
    // Check if authentication is already in progress
    if (isAuthenticating) {
      throw new Error("Authentication already in progress. Please wait.");
    }

    try {
      isAuthenticating = true;

      const response = await apiClient.post("login-sp", {
        email: credentials.email,
        password: credentials.password,
        serviceProviderId: credentials.serviceProviderId || null,
      });

      return response.data;
    } catch (error) {
      throw error;
    } finally {
      // Always reset the flag even if an error occurs
      isAuthenticating = false;
    }
  },

  /**
   * Check if authentication is in progress
   */
  isAuthenticating(): boolean {
    return isAuthenticating;
  },

  /**
   * Reset the authentication flag (useful for error recovery)
   */
  resetAuthFlag(): void {
    isAuthenticating = false;
  },
};

export default apiClient;
