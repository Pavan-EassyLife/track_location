"use client";

import { useEffect, useRef, useState, useCallback } from "react";
import { useParams } from "next/navigation";
import io, { Socket } from "socket.io-client";
import Script from "next/script";
import axios from "axios";

declare global {
  interface Window {
    google: any;
  }
}

interface SpLocation {
  lat: number;
  lng: number;
  online: boolean;
  updatedAt: number;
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

export default function TrackSPPage() {
  const params = useParams();
  const trackingId = params.trackingId as string;

  const mapRef = useRef<any>(null);
  const mapContainer = useRef<HTMLDivElement>(null);
  const socketRef = useRef<Socket | null>(null);
  const spMarkerRef = useRef<any>(null);
  const destinationMarkersRef = useRef<any[]>([]);
  const infoWindowRef = useRef<any>(null);
  const directionsRendererRef = useRef<any>(null);
  const directionsServiceRef = useRef<any>(null);
  const routeThrottleRef = useRef<number>(0);
  const addressesRef = useRef<Address[]>([]);

  const [spLocation, setSpLocation] = useState<SpLocation | null>(null);
  const [addresses, setAddresses] = useState<Address[]>([]);
  const [spOnline, setSpOnline] = useState(false);
  const [connectionStatus, setConnectionStatus] = useState("Disconnected");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [routeInfo, setRouteInfo] = useState<{ distance: string; duration: string } | null>(null);
  const [mapReady, setMapReady] = useState(false);

  const formatAddress = (addr: Address) => {
    return [addr.flat_no, addr.building_name, addr.street_address, addr.landmark, addr.city, addr.state, addr.postal_code]
      .filter(Boolean)
      .join(", ");
  };

  const updateSpMarker = useCallback((lat: number, lng: number) => {
    if (!mapRef.current || !window.google?.maps) return;
    const pos = { lat, lng };
    if (spMarkerRef.current) {
      spMarkerRef.current.setPosition(pos);
    } else {
      spMarkerRef.current = new window.google.maps.Marker({
        position: pos,
        map: mapRef.current,
        title: "Service Provider",
        icon: {
          path: window.google.maps.SymbolPath.CIRCLE,
          scale: 10,
          fillColor: "#3B82F6",
          fillOpacity: 1,
          strokeColor: "#fff",
          strokeWeight: 3,
        },
        zIndex: 10,
      });
    }
    mapRef.current.panTo(pos);
  }, []);

  const addDestinationMarkers = useCallback((addrs: Address[]) => {
    if (!mapRef.current || !window.google?.maps) return;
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
        title: formatAddress(addr),
        icon: { url: "http://maps.google.com/mapfiles/ms/icons/red-dot.png" },
      });
      marker.addListener("click", () => {
        infoWindowRef.current.setContent(`
          <div style="max-width:250px;font-family:sans-serif;">
            <strong>${addr.address_type.toUpperCase()}</strong><br/>
            <span>${addr.flat_no} ${addr.building_name}</span><br/>
            <span>${addr.street_address}</span><br/>
            ${addr.landmark ? `<span>Near: ${addr.landmark}</span><br/>` : ""}
            <span>${addr.city}, ${addr.state} ${addr.postal_code}</span>
          </div>`);
        infoWindowRef.current.open(mapRef.current, marker);
      });
      destinationMarkersRef.current.push(marker);
    });
    // Fit bounds to show all markers
    const bounds = new window.google.maps.LatLngBounds();
    if (spMarkerRef.current) bounds.extend(spMarkerRef.current.getPosition());
    destinationMarkersRef.current.forEach((m) => bounds.extend(m.getPosition()));
    if (!bounds.isEmpty()) mapRef.current.fitBounds(bounds, 60);
  }, []);

  // Draw driving route from SP to destination(s)
  const drawRoute = useCallback((origin: { lat: number; lng: number }, addrs: Address[]) => {
    if (!mapRef.current || !window.google?.maps) return;
    const validAddrs = addrs.filter((a) => !isNaN(parseFloat(a.latitude)) && !isNaN(parseFloat(a.longitude)));
    if (validAddrs.length === 0) return;

    // Throttle — max 1 route request every 5 seconds to avoid quota issues
    const now = Date.now();
    if (now - routeThrottleRef.current < 5000) return;
    routeThrottleRef.current = now;

    if (!directionsServiceRef.current) {
      directionsServiceRef.current = new window.google.maps.DirectionsService();
    }
    if (!directionsRendererRef.current) {
      directionsRendererRef.current = new window.google.maps.DirectionsRenderer({
        map: mapRef.current,
        suppressMarkers: true, // we already have custom markers
        polylineOptions: {
          strokeColor: "#4F46E5",
          strokeWeight: 5,
          strokeOpacity: 0.7,
        },
      });
    }

    // First address = final destination; if multiple, rest are waypoints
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
          // Extract total distance & duration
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

  const initMap = useCallback(() => {
    if (!mapContainer.current || !window.google?.maps) return;
    if (mapRef.current) return;
    try {
      mapRef.current = new window.google.maps.Map(mapContainer.current, {
        zoom: 14,
        center: { lat: 28.6139, lng: 77.209 },
        mapTypeId: "roadmap",
        zoomControl: true,
        fullscreenControl: true,
        streetViewControl: false,
      });
      console.log("✅ Viewer map initialized");
      setMapReady(true);
    } catch (err) {
      console.error("Failed to init map:", err);
      setError("Failed to initialize map");
    }
  }, []);

  // Fetch initial SP data via REST API
  useEffect(() => {
    if (!trackingId) return;
    const fetchInitialData = async () => {
      try {
        setLoading(true);
        const res = await axios.get(`${SOCKET_URL}/api/v2.0.0/sp-tracking/${trackingId}/live-location`);
        const { data } = res.data;
        if (data?.spLocation) {
          setSpLocation(data.spLocation);
          setSpOnline(data.spLocation.online);
          updateSpMarker(data.spLocation.lat, data.spLocation.lng);
        }
        if (data?.addresses) {
          setAddresses(data.addresses);
          addressesRef.current = data.addresses;
          addDestinationMarkers(data.addresses);
          // Draw driving route from SP to destinations
          if (data?.spLocation) {
            drawRoute({ lat: data.spLocation.lat, lng: data.spLocation.lng }, data.addresses);
          }
        }
      } catch (err: any) {
        console.error("Failed to fetch SP location:", err);
        setError(err?.response?.data?.message || "Failed to load tracking data");
      } finally {
        setLoading(false);
      }
    };
    fetchInitialData();
  }, [trackingId, updateSpMarker, addDestinationMarkers, drawRoute]);

  // Socket.IO — join tracking room for real-time updates
  useEffect(() => {
    if (!trackingId) return;
    socketRef.current = io(SOCKET_URL, {
      reconnection: true,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 5000,
      reconnectionAttempts: 10,
    });
    socketRef.current.on("connect", () => {
      console.log("✅ Viewer socket connected:", socketRef.current?.id);
      setConnectionStatus("Connected");
      socketRef.current?.emit("join_tracking", { trackingId }, (ack: any) => {
        console.log("✅ join_tracking ack:", ack);
        if (ack?.lastLocation) {
          const { lat, lng } = ack.lastLocation;
          setSpLocation((prev) =>
            prev ? { ...prev, lat, lng } : { lat, lng, online: true, updatedAt: Date.now() }
          );
          updateSpMarker(lat, lng);
        }
        if (ack?.online !== undefined) setSpOnline(ack.online);
      });
    });
    socketRef.current.on("disconnect", () => {
      console.log("❌ Viewer socket disconnected");
      setConnectionStatus("Disconnected");
    });
    socketRef.current.on("connect_error", (err) => {
      console.error("🔴 Socket error:", err);
      setConnectionStatus("Error");
    });
    socketRef.current.on("live_location", (data) => {
      console.log("📍 Live location update:", data);
      const { lat, lng } = data;
      if (lat != null && lng != null) {
        setSpLocation((prev) =>
          prev ? { ...prev, lat, lng, updatedAt: Date.now() } : { lat, lng, online: true, updatedAt: Date.now() }
        );
        updateSpMarker(lat, lng);
        // Re-draw route as SP moves (throttled to 1 req per 5s)
        if (addressesRef.current.length > 0) {
          drawRoute({ lat, lng }, addressesRef.current);
        }
      }
    });
    socketRef.current.on("sp_status", (data) => {
      console.log("🔄 SP status:", data);
      setSpOnline(data.online);
    });
    return () => {
      socketRef.current?.disconnect();
    };
  }, [trackingId, updateSpMarker, drawRoute]);

  // When map initializes and data already exists, render markers + route
  useEffect(() => {
    if (!mapReady || !mapRef.current) return;
    if (spLocation) updateSpMarker(spLocation.lat, spLocation.lng);
    if (addresses.length > 0) {
      addDestinationMarkers(addresses);
      if (spLocation) {
        drawRoute({ lat: spLocation.lat, lng: spLocation.lng }, addresses);
      }
    }
  }, [mapReady, spLocation, addresses, updateSpMarker, addDestinationMarkers, drawRoute]);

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
            <div className="flex justify-between items-center h-14">
              <div>
                <h1 className="text-xl font-bold text-gray-900">📍 SP Live Tracker</h1>
                <p className="text-xs text-gray-500">Tracking ID: {trackingId}</p>
              </div>
              <div className="flex items-center gap-3">
                {/* SP Online/Offline badge */}
                <span
                  className={`px-3 py-1 rounded-full text-xs font-semibold ${
                    spOnline ? "bg-green-100 text-green-800" : "bg-red-100 text-red-800"
                  }`}
                >
                  SP {spOnline ? "Online" : "Offline"}
                </span>
                {/* Socket connection badge */}
                <span
                  className={`px-3 py-1 rounded-full text-xs font-semibold ${
                    connectionStatus === "Connected"
                      ? "bg-green-100 text-green-800"
                      : "bg-gray-100 text-gray-800"
                  }`}
                >
                  {connectionStatus}
                </span>
              </div>
            </div>
          </div>
        </nav>

        {/* Error */}
        {error && (
          <div className="bg-red-50 border-l-4 border-red-400 p-3 mx-4 mt-2 rounded">
            <p className="text-sm font-medium text-red-700">{error}</p>
          </div>
        )}

        {/* Main Content */}
        <div className="flex-1 flex flex-col lg:flex-row gap-4 p-4 min-h-0">
          {/* Map */}
          <div className="flex-1 rounded-lg overflow-hidden shadow-lg min-h-0 relative">
            <div ref={mapContainer} className="w-full h-full min-h-[400px] bg-gray-200"></div>
            {/* Loading overlay */}
            {loading && (
              <div className="absolute inset-0 flex items-center justify-center bg-gray-100 bg-opacity-80 z-10">
                <div className="text-center">
                  <div className="animate-spin rounded-full h-10 w-10 border-b-2 border-blue-600 mx-auto mb-3"></div>
                  <p className="text-sm font-medium text-gray-700">Loading tracking data...</p>
                </div>
              </div>
            )}
          </div>

          {/* Side Panel */}
          <div className="w-full lg:w-80 space-y-4 overflow-y-auto">
            {/* SP Location Card */}
            {spLocation && (
              <div className="bg-white rounded-lg shadow p-4 space-y-2">
                <h3 className="font-semibold text-gray-900 flex items-center gap-2">
                  🔵 Service Provider Location
                </h3>
                <div className="text-sm space-y-1">
                  <p><span className="text-gray-600">Lat:</span> <span className="font-mono">{spLocation.lat.toFixed(6)}</span></p>
                  <p><span className="text-gray-600">Lng:</span> <span className="font-mono">{spLocation.lng.toFixed(6)}</span></p>
                  <p><span className="text-gray-600">Last update:</span> <span className="font-mono text-xs">{new Date(spLocation.updatedAt * 1000).toLocaleTimeString()}</span></p>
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
          </div>
        </div>
      </div>
    </>
  );
}

