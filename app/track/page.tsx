"use client";

import { useSession, signOut } from "next-auth/react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useCallback } from "react";
import io, { Socket } from "socket.io-client";
import Script from "next/script";
import axios from "axios";

declare global {
  interface Window {
    google: any;
  }
}

interface Address {
  id: string;
  flat_no: string;
  building_name: string;
  street_address: string;
  landmark: string;
  city: string;
  state: string;
  country: string;
  postal_code: string;
  latitude: string;
  longitude: string;
  address_type: string;
}

const GOOGLE_MAPS_API_KEY = process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY;
const SOCKET_URL = process.env.NEXT_PUBLIC_SOCKET_URL || "http://localhost:5001";

export default function TrackingPage() {
  const { data: session, status } = useSession();
  const router = useRouter();
  const mapRef = useRef<any>(null);
  const mapContainer = useRef<HTMLDivElement>(null);
  const socketRef = useRef<Socket | null>(null);
  const markerRef = useRef<any>(null);
  const watchIdRef = useRef<number | null>(null);
  const destinationMarkersRef = useRef<any[]>([]);
  const infoWindowRef = useRef<any>(null);
  const directionsRendererRef = useRef<any>(null);
  const directionsServiceRef = useRef<any>(null);
  const routeThrottleRef = useRef<number>(0);
  const addressesRef = useRef<Address[]>([]);

  const [location, setLocation] = useState<{ lat: number; lng: number } | null>(null);
  const [accuracy, setAccuracy] = useState<number | null>(null);
  const [isTracking, setIsTracking] = useState(false);
  const [error, setError] = useState<string>("");
  const [connectionStatus, setConnectionStatus] = useState("Disconnected");
  const [addresses, setAddresses] = useState<Address[]>([]);
  const [routeInfo, setRouteInfo] = useState<{ distance: string; duration: string } | null>(null);

  // Initialize Google Map — called by next/script onReady (fires on every mount + reload)
  const initMap = useCallback(() => {
    if (!mapContainer.current || !window.google?.maps) return;
    // Avoid re-creating if already initialized on this container
    if (mapRef.current) return;
    try {
      const map = new window.google.maps.Map(mapContainer.current, {
        zoom: 15,
        center: { lat: 28.6139, lng: 77.209 },
        mapTypeId: "roadmap",
        zoomControl: true,
        fullscreenControl: true,
        streetViewControl: false,
      });
      mapRef.current = map;
      console.log("✅ Google Map initialized");
    } catch (err) {
      console.error("Failed to initialize map:", err);
      setError("Failed to initialize map");
    }
  }, []);

  // Add destination markers on the map (red pins with info windows)
  const addDestinationMarkers = useCallback((addrs: Address[]) => {
    if (!mapRef.current || !window.google?.maps) return;
    // Clear old destination markers
    destinationMarkersRef.current.forEach((m) => m.setMap(null));
    destinationMarkersRef.current = [];
    if (!infoWindowRef.current) {
      infoWindowRef.current = new window.google.maps.InfoWindow();
    }
    addrs.forEach((addr) => {
      const lat = parseFloat(addr.latitude);
      const lng = parseFloat(addr.longitude);
      if (isNaN(lat) || isNaN(lng)) return;
      const marker = new window.google.maps.Marker({
        position: { lat, lng },
        map: mapRef.current,
        title: `${addr.address_type}: ${addr.building_name}, ${addr.street_address}`,
        icon: { url: "http://maps.google.com/mapfiles/ms/icons/red-dot.png" },
      });
      marker.addListener("click", () => {
        infoWindowRef.current.setContent(`
          <div style="max-width:250px;font-family:sans-serif;">
            <strong>📌 ${addr.address_type.toUpperCase()}</strong><br/>
            <span>${addr.flat_no} ${addr.building_name}</span><br/>
            <span>${addr.street_address}</span><br/>
            ${addr.landmark ? `<span>Near: ${addr.landmark}</span><br/>` : ""}
            <span>${addr.city}, ${addr.state} ${addr.postal_code}</span>
          </div>`);
        infoWindowRef.current.open(mapRef.current, marker);
      });
      destinationMarkersRef.current.push(marker);
    });
    // Fit map to show SP + all destinations
    const bounds = new window.google.maps.LatLngBounds();
    if (markerRef.current) bounds.extend(markerRef.current.getPosition());
    destinationMarkersRef.current.forEach((m) => bounds.extend(m.getPosition()));
    if (!bounds.isEmpty()) mapRef.current.fitBounds(bounds, 60);
  }, []);

  // Draw driving route from SP to destination(s)
  const drawRoute = useCallback((origin: { lat: number; lng: number }, addrs: Address[]) => {
    if (!mapRef.current || !window.google?.maps) return;
    const validAddrs = addrs.filter((a) => !isNaN(parseFloat(a.latitude)) && !isNaN(parseFloat(a.longitude)));
    if (validAddrs.length === 0) return;

    // Throttle — max 1 route request every 5 seconds
    const now = Date.now();
    if (now - routeThrottleRef.current < 5000) return;
    routeThrottleRef.current = now;

    if (!directionsServiceRef.current) {
      directionsServiceRef.current = new window.google.maps.DirectionsService();
    }
    if (!directionsRendererRef.current) {
      directionsRendererRef.current = new window.google.maps.DirectionsRenderer({
        map: mapRef.current,
        suppressMarkers: true,
        polylineOptions: {
          strokeColor: "#4F46E5",
          strokeWeight: 5,
          strokeOpacity: 0.7,
        },
      });
    }

    const finalDest = validAddrs[validAddrs.length - 1];
    const waypoints = validAddrs.slice(0, -1).map((a) => ({
      location: new window.google.maps.LatLng(parseFloat(a.latitude), parseFloat(a.longitude)),
      stopover: true,
    }));

    directionsServiceRef.current.route(
      {
        origin: new window.google.maps.LatLng(origin.lat, origin.lng),
        destination: new window.google.maps.LatLng(parseFloat(finalDest.latitude), parseFloat(finalDest.longitude)),
        waypoints,
        travelMode: window.google.maps.TravelMode.DRIVING,
        optimizeWaypoints: true,
      },
      (result: any, status: any) => {
        if (status === "OK" && result) {
          directionsRendererRef.current.setDirections(result);
          const legs = result.routes[0]?.legs || [];
          let totalDist = 0;
          let totalSec = 0;
          legs.forEach((leg: any) => {
            totalDist += leg.distance?.value || 0;
            totalSec += leg.duration?.value || 0;
          });
          const km = (totalDist / 1000).toFixed(1);
          const mins = Math.ceil(totalSec / 60);
          setRouteInfo({ distance: `${km} km`, duration: `${mins} min` });
          console.log(`✅ Route drawn: ${km} km, ${mins} min`);
        } else {
          console.error("Directions request failed:", status);
        }
      }
    );
  }, []);

  // Fetch destination addresses from REST API
  const fetchDestinations = useCallback(async (trackingId: string) => {
    try {
      const res = await axios.get(`${SOCKET_URL}/api/v2.0.0/sp-tracking/${trackingId}/live-location`);
      const { data } = res.data;
      if (data?.addresses && data.addresses.length > 0) {
        setAddresses(data.addresses);
        addressesRef.current = data.addresses;
        addDestinationMarkers(data.addresses);
        console.log("✅ Destinations loaded:", data.addresses.length);
        return data.addresses as Address[];
      }
    } catch (err) {
      console.error("Failed to fetch destinations:", err);
    }
    return null;
  }, [addDestinationMarkers]);

  // Initialize Socket.IO
  useEffect(() => {
    if (!session?.user?.id) return;

    const socketUrl = process.env.NEXT_PUBLIC_SOCKET_URL || "http://localhost:5001";
    socketRef.current = io(socketUrl, {
      reconnection: true,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 5000,
      reconnectionAttempts: 5,
    });

    socketRef.current.on("connect", () => {
      console.log("✅ Socket connected:", socketRef.current?.id);
      setConnectionStatus("Connected");
    });

    socketRef.current.on("disconnect", () => {
      console.log("❌ Socket disconnected");
      setConnectionStatus("Disconnected");
    });

    socketRef.current.on("connect_error", (error) => {
      console.error("🔴 Socket error:", error);
      setConnectionStatus("Error");
    });

    // Listen for live location broadcasts from server
    socketRef.current.on("live_location", (data) => {
      console.log("📍 Live location received:", data);
      const { lat, lng, accuracy: acc } = data;
      if (lat != null && lng != null) {
        const newLocation = { lat, lng };
        setLocation(newLocation);
        if (acc != null) setAccuracy(acc);

        // Update map marker
        if (mapRef.current) {
          mapRef.current.setCenter(newLocation);
          if (markerRef.current) {
            markerRef.current.setMap(null);
          }
          markerRef.current = new window.google.maps.Marker({
            position: newLocation,
            map: mapRef.current,
            title: `Lat: ${lat.toFixed(6)}, Lng: ${lng.toFixed(6)}`,
            icon: {
              path: window.google.maps.SymbolPath.CIRCLE,
              scale: 8,
              fillColor: "#4F46E5",
              fillOpacity: 1,
              strokeColor: "#fff",
              strokeWeight: 2,
            },
          });
        }
      }
    });

    // Listen for SP online/offline status
    socketRef.current.on("sp_status", (data) => {
      console.log("🔄 SP status:", data);
    });

    return () => {
      socketRef.current?.disconnect();
    };
  }, [session?.user?.id]);

  // Start location tracking
  const startTracking = () => {
    if (!navigator.geolocation) {
      setError("Geolocation is not supported by your browser");
      return;
    }

    setIsTracking(true);
    setError("");

    const trackingId = session?.user?.id;

    // 1. Tell server SP is starting tracking
    if (socketRef.current && trackingId) {
      socketRef.current.emit(
        "start_tracking",
        {
          trackingId,
          spId: session?.user?.serviceProviderId || trackingId,
          orderId: null,
        },
        (ack: any) => {
          console.log("✅ start_tracking ack:", ack);
        }
      );
    }

    // 2. Fetch destination addresses so SP can see where they need to go
    if (trackingId) {
      fetchDestinations(trackingId).then((addrs) => {
        if (addrs) {
          // Draw route once we have first GPS fix + destinations
          navigator.geolocation.getCurrentPosition((pos) => {
            drawRoute({ lat: pos.coords.latitude, lng: pos.coords.longitude }, addrs);
          });
        }
      });
    }

    // 3. Start GPS watch — each update emits location_update to server
    watchIdRef.current = navigator.geolocation.watchPosition(
      (position) => {
        const { latitude, longitude, accuracy: acc } = position.coords;
        const newLocation = { lat: latitude, lng: longitude };
        setLocation(newLocation);
        setAccuracy(acc);

        // Update map
        if (mapRef.current && window.google?.maps) {
          mapRef.current.setCenter(newLocation);

          if (markerRef.current) {
            markerRef.current.setMap(null);
          }

          markerRef.current = new window.google.maps.Marker({
            position: newLocation,
            map: mapRef.current,
            title: `Lat: ${latitude.toFixed(6)}, Lng: ${longitude.toFixed(6)}`,
            icon: {
              path: window.google.maps.SymbolPath.CIRCLE,
              scale: 8,
              fillColor: "#4F46E5",
              fillOpacity: 1,
              strokeColor: "#fff",
              strokeWeight: 2,
            },
          });

          new window.google.maps.Circle({
            center: newLocation,
            radius: acc,
            map: mapRef.current,
            fillColor: "#4F46E5",
            fillOpacity: 0.1,
            strokeColor: "#4F46E5",
            strokeOpacity: 0.4,
            strokeWeight: 1,
          });
        }

        // Send location to server
        if (socketRef.current && trackingId) {
          socketRef.current.emit("location_update", {
            trackingId,
            lat: latitude,
            lng: longitude,
            accuracy: acc,
            timestamp: new Date().toISOString(),
            name: session?.user?.name,
            phone: session?.user?.phone,
          });
        }

        // Re-draw route as SP moves (throttled to 1 req per 5s)
        if (addressesRef.current.length > 0) {
          drawRoute({ lat: latitude, lng: longitude }, addressesRef.current);
        }
      },
      (err) => {
        console.error("Geolocation error:", err);
        let errorMessage = "Unable to get location";
        switch (err.code) {
          case err.PERMISSION_DENIED:
            errorMessage = "Location permission denied. Please enable location access.";
            break;
          case err.POSITION_UNAVAILABLE:
            errorMessage = "Location information is unavailable.";
            break;
          case err.TIMEOUT:
            errorMessage = "Location request timed out.";
            break;
        }
        setError(errorMessage);
        setIsTracking(false);
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
    ) as any;
  };

  // Stop location tracking
  const stopTracking = () => {
    if (watchIdRef.current !== null) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }

    // Tell server SP stopped tracking
    const trackingId = session?.user?.id;
    if (socketRef.current && trackingId) {
      socketRef.current.emit(
        "stop_tracking",
        { trackingId },
        (ack: any) => {
          console.log("🔴 stop_tracking ack:", ack);
        }
      );
    }

    setIsTracking(false);
    setLocation(null);
    setAccuracy(null);
    setAddresses([]);
    if (markerRef.current) {
      markerRef.current.setMap(null);
      markerRef.current = null;
    }
    // Clear destination markers
    destinationMarkersRef.current.forEach((m) => m.setMap(null));
    destinationMarkersRef.current = [];
    // Clear route
    if (directionsRendererRef.current) {
      directionsRendererRef.current.setMap(null);
      directionsRendererRef.current = null;
    }
    addressesRef.current = [];
    setRouteInfo(null);
  };

  const handleLogout = async () => {
    stopTracking();
    await signOut({ redirect: true, callbackUrl: "/login" });
  };

  // Redirect if not authenticated
  useEffect(() => {
    if (status === "unauthenticated") {
      router.push("/login");
    }
  }, [status, router]);

  if (status === "loading") {
    return (
      <div className="flex items-center justify-center min-h-screen bg-gray-50">
        <div className="text-center">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-indigo-600 mx-auto mb-4"></div>
          <h1 className="text-2xl font-semibold text-gray-900">Loading...</h1>
        </div>
      </div>
    );
  }

  if (status === "unauthenticated") {
    return null;
  }

  return (
    <>
    <Script
      src={`https://maps.googleapis.com/maps/api/js?key=${GOOGLE_MAPS_API_KEY}`}
      strategy="afterInteractive"
      onReady={initMap}
    />
    <div className="h-screen bg-gray-50 flex flex-col overflow-hidden">
      {/* Header */}
      <nav className="bg-white shadow-sm sticky top-0 z-50">
        <div className="max-w-full mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex justify-between items-center h-16">
            <div>
              <h1 className="text-2xl font-bold text-gray-900">Live Location Tracker</h1>
              <p className="text-xs text-gray-500">Tracking: {session?.user?.name || session?.user?.email}</p>
            </div>
            <button
              onClick={handleLogout}
              className="bg-red-600 hover:bg-red-700 text-white px-4 py-2 rounded font-medium transition"
            >
              Logout
            </button>
          </div>
        </div>
      </nav>

      {/* Main Content */}
      <div className="flex-1 flex flex-col lg:flex-row gap-4 p-4 min-h-0">
        {/* Map */}
        <div className="flex-1 rounded-lg overflow-hidden shadow-lg min-h-0">
          <div ref={mapContainer} className="w-full h-full min-h-[400px] bg-gray-200"></div>
        </div>

        {/* Side Panel */}
        <div className="w-full lg:w-80 space-y-4 overflow-y-auto">
          {/* Status Card */}
          <div className="bg-white rounded-lg shadow p-4">
            <div className="space-y-3">
              <div className="flex justify-between items-center">
                <span className="text-gray-600 font-medium">Connection:</span>
                <span
                  className={`px-3 py-1 rounded-full text-xs font-semibold ${
                    connectionStatus === "Connected" ? "bg-green-100 text-green-800" : "bg-red-100 text-red-800"
                  }`}
                >
                  {connectionStatus}
                </span>
              </div>

              <div className="flex justify-between items-center">
                <span className="text-gray-600 font-medium">Tracking:</span>
                <span
                  className={`px-3 py-1 rounded-full text-xs font-semibold ${
                    isTracking ? "bg-blue-100 text-blue-800" : "bg-gray-100 text-gray-800"
                  }`}
                >
                  {isTracking ? "Active" : "Inactive"}
                </span>
              </div>
            </div>
          </div>

          {/* Location Details */}
          {location && (
            <div className="bg-white rounded-lg shadow p-4 space-y-2">
              <h3 className="font-semibold text-gray-900">Current Location</h3>
              <div className="text-sm space-y-1">
                <p>
                  <span className="text-gray-600">Latitude:</span>{" "}
                  <span className="font-mono">{location.lat.toFixed(6)}</span>
                </p>
                <p>
                  <span className="text-gray-600">Longitude:</span>{" "}
                  <span className="font-mono">{location.lng.toFixed(6)}</span>
                </p>
                {accuracy && (
                  <p>
                    <span className="text-gray-600">Accuracy:</span>{" "}
                    <span className="font-mono">{accuracy.toFixed(2)}m</span>
                  </p>
                )}
              </div>
            </div>
          )}

          {/* Route Info */}
          {routeInfo && (
            <div className="bg-white rounded-lg shadow p-4 space-y-2">
              <h3 className="font-semibold text-gray-900">🚗 Route Info</h3>
              <div className="text-sm space-y-1">
                <p><span className="text-gray-600">Distance:</span> <span className="font-mono font-semibold">{routeInfo.distance}</span></p>
                <p><span className="text-gray-600">ETA:</span> <span className="font-mono font-semibold">{routeInfo.duration}</span></p>
              </div>
            </div>
          )}

          {/* Destination Addresses */}
          {addresses.length > 0 && (
            <div className="bg-white rounded-lg shadow p-4 space-y-3">
              <h3 className="font-semibold text-gray-900">📌 Destination{addresses.length > 1 ? "s" : ""}</h3>
              {addresses.map((addr, i) => (
                <div key={addr.id || i} className="text-sm border-l-4 border-red-400 pl-3 py-1">
                  <p className="font-medium text-gray-800 capitalize">{addr.address_type}</p>
                  <p className="text-gray-600">
                    {addr.flat_no} {addr.building_name}, {addr.street_address}
                  </p>
                  {addr.landmark && <p className="text-gray-500 text-xs">Near: {addr.landmark}</p>}
                  <p className="text-gray-500 text-xs">
                    {addr.city}, {addr.state} {addr.postal_code}
                  </p>
                </div>
              ))}
            </div>
          )}

          {/* User Information */}
          <div className="bg-white rounded-lg shadow p-4">
            <h3 className="font-semibold text-gray-900 mb-2">User Info</h3>
            <div className="text-xs space-y-1">
              {session?.user?.name && (
                <p>
                  <span className="text-gray-600">Name:</span> {session.user.name}
                </p>
              )}
              {session?.user?.phone && (
                <p>
                  <span className="text-gray-600">Phone:</span> {session.user.phone}
                </p>
              )}
              {session?.user?.serviceProviderId && (
                <p>
                  <span className="text-gray-600">Provider ID:</span> {session.user.serviceProviderId}
                </p>
              )}
            </div>
          </div>

          {/* Error Alert */}
          {error && (
            <div className="bg-red-50 border-l-4 border-red-400 p-4 rounded">
              <p className="text-sm font-medium text-red-700">{error}</p>
            </div>
          )}

          {/* Control Buttons */}
          <div className="space-y-2">
            {!isTracking ? (
              <button
                onClick={startTracking}
                className="w-full bg-green-600 hover:bg-green-700 text-white px-4 py-3 rounded-lg font-semibold transition flex items-center justify-center gap-2"
              >
                <svg
                  className="w-5 h-5"
                  fill="none"
                  stroke="currentColor"
                  viewBox="0 0 24 24"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={2}
                    d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z"
                  />
                </svg>
                Start Tracking
              </button>
            ) : (
              <button
                onClick={stopTracking}
                className="w-full bg-red-600 hover:bg-red-700 text-white px-4 py-3 rounded-lg font-semibold transition flex items-center justify-center gap-2"
              >
                <svg
                  className="w-5 h-5"
                  fill="none"
                  stroke="currentColor"
                  viewBox="0 0 24 24"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={2}
                    d="M6 18L18 6M6 6l12 12"
                  />
                </svg>
                Stop Tracking
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
    </>
  );
}
