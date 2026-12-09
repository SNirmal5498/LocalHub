import React, { useEffect, useRef } from 'react';
import L from 'leaflet';
import { DeliveryZone } from '../../types/index.js';
import { isValidCoordinate } from '../../utils/location.js';
import { MapPin } from 'lucide-react';

interface DeliveryZoneMapProps {
  centerLatitude?: number | null;
  centerLongitude?: number | null;
  storeName?: string;
  zones?: Array<Partial<DeliveryZone>>;
  previewRadiusKm?: number | null;
  previewMinRadiusKm?: number | null;
  previewColor?: string;
  pinCoordinates?: { latitude: number; longitude: number } | null;
  onPickCoordinates?: (latitude: number, longitude: number) => void;
  height?: string;
  className?: string;
}

export const DeliveryZoneMap: React.FC<DeliveryZoneMapProps> = ({
  centerLatitude,
  centerLongitude,
  storeName = 'Store Location',
  zones = [],
  previewRadiusKm = null,
  previewMinRadiusKm = null,
  previewColor = '#f59e0b',
  pinCoordinates = null,
  onPickCoordinates,
  height = '280px',
  className = '',
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const onPickRef = useRef(onPickCoordinates);
  useEffect(() => {
    onPickRef.current = onPickCoordinates;
  }, [onPickCoordinates]);

  const hasCenter = isValidCoordinate(centerLatitude, centerLongitude);
  const hasPin = Boolean(
    pinCoordinates && isValidCoordinate(pinCoordinates.latitude, pinCoordinates.longitude)
  );

  const initialCenter: [number, number] | null = hasCenter
    ? [centerLatitude!, centerLongitude!]
    : hasPin
      ? [pinCoordinates!.latitude, pinCoordinates!.longitude]
      : null;

  useEffect(() => {
    if (!containerRef.current || !initialCenter) {
      if (mapRef.current) {
        mapRef.current.remove();
        mapRef.current = null;
      }
      return;
    }

    if (mapRef.current) {
      mapRef.current.remove();
      mapRef.current = null;
    }

    const map = L.map(containerRef.current, {
      center: initialCenter,
      zoom: 12,
      scrollWheelZoom: false,
    });
    mapRef.current = map;

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 19,
    }).addTo(map);

    const bounds = L.latLngBounds([]);

    if (hasCenter) {
      const storeIcon = L.divIcon({
        className: 'localhub-store-pin',
        html: `<div style="width:28px;height:28px;background:#f59e0b;border:3px solid #fff;border-radius:50% 50% 50% 0;transform:rotate(-45deg);box-shadow:0 3px 8px rgba(0,0,0,.3);"></div>`,
        iconSize: [28, 28],
        iconAnchor: [14, 28],
      });
      L.marker([centerLatitude!, centerLongitude!], { icon: storeIcon })
        .bindPopup(`<strong>${storeName}</strong>`)
        .addTo(map);
      bounds.extend([centerLatitude!, centerLongitude!]);
    }

    // Draw saved radius zones
    for (const zone of zones) {
      if (zone.zoneType !== 'radius' || !zone.radiusKm || zone.radiusKm <= 0) continue;
      const zLat = isValidCoordinate(zone.centerLatitude, zone.centerLongitude)
        ? zone.centerLatitude!
        : centerLatitude;
      const zLng = isValidCoordinate(zone.centerLatitude, zone.centerLongitude)
        ? zone.centerLongitude!
        : centerLongitude;
      if (!isValidCoordinate(zLat, zLng)) continue;

      const color = zone.color || '#f59e0b';
      const circle = L.circle([zLat!, zLng!], {
        radius: zone.radiusKm * 1000,
        color,
        weight: zone.isActive === false ? 1.5 : 2,
        dashArray: zone.isActive === false ? '6 6' : undefined,
        fillColor: color,
        fillOpacity: zone.isActive === false ? 0.05 : 0.14,
      }).addTo(map);

      circle.bindPopup(
        `<div style="font-size:12px;"><strong>${zone.name || 'Radius Zone'}</strong><br/>${zone.minRadiusKm || 0}–${zone.radiusKm} km ${zone.isActive === false ? '(Inactive)' : ''}</div>`
      );

      if (circle.getBounds) {
        bounds.extend(circle.getBounds());
      }
    }

    // Draw live preview circle when editing/creating
    if (previewRadiusKm && previewRadiusKm > 0 && hasCenter) {
      const circle = L.circle([centerLatitude!, centerLongitude!], {
        radius: previewRadiusKm * 1000,
        color: previewColor,
        weight: 2.5,
        fillColor: previewColor,
        fillOpacity: 0.18,
      }).addTo(map);
      if (circle.getBounds) {
        bounds.extend(circle.getBounds());
      }
      if (previewMinRadiusKm && previewMinRadiusKm > 0 && previewMinRadiusKm < previewRadiusKm) {
        L.circle([centerLatitude!, centerLongitude!], {
          radius: previewMinRadiusKm * 1000,
          color: previewColor,
          weight: 1.5,
          dashArray: '4 4',
          fillOpacity: 0,
        }).addTo(map);
      }
    }

    // Draw custom selected coordinate pin (e.g. customer pin or simulator point)
    if (hasPin) {
      const customerIcon = L.divIcon({
        className: 'localhub-customer-pin',
        html: `<div style="width:24px;height:24px;background:#2563eb;border:3px solid #fff;border-radius:50%;box-shadow:0 3px 8px rgba(0,0,0,.3);"></div>`,
        iconSize: [24, 24],
        iconAnchor: [12, 12],
      });
      L.marker([pinCoordinates!.latitude, pinCoordinates!.longitude], { icon: customerIcon })
        .bindPopup('Selected Location')
        .addTo(map);
      bounds.extend([pinCoordinates!.latitude, pinCoordinates!.longitude]);
    }

    if (onPickRef.current) {
      map.on('click', (evt: L.LeafletMouseEvent) => {
        const lat = Number(evt.latlng.lat.toFixed(6));
        const lng = Number(evt.latlng.lng.toFixed(6));
        onPickRef.current?.(lat, lng);
      });
    }

    if (bounds.isValid()) {
      map.fitBounds(bounds, { padding: [28, 28], maxZoom: 14 });
    }

    setTimeout(() => {
      map.invalidateSize();
    }, 150);

    return () => {
      if (mapRef.current) {
        mapRef.current.remove();
        mapRef.current = null;
      }
    };
  }, [
    centerLatitude,
    centerLongitude,
    storeName,
    JSON.stringify(
      zones.map(z => ({
        _id: z._id,
        zoneType: z.zoneType,
        radiusKm: z.radiusKm,
        minRadiusKm: z.minRadiusKm,
        centerLatitude: z.centerLatitude,
        centerLongitude: z.centerLongitude,
        color: z.color,
        isActive: z.isActive,
      }))
    ),
    previewRadiusKm,
    previewMinRadiusKm,
    previewColor,
    pinCoordinates?.latitude,
    pinCoordinates?.longitude,
  ]);

  if (!initialCenter) {
    return (
      <div
        style={{ height }}
        className={`flex flex-col items-center justify-center p-6 text-center rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900/60 space-y-2 ${className}`}
      >
        <MapPin className="w-6 h-6 text-amber-500" />
        <p className="text-xs font-semibold text-neutral-700 dark:text-neutral-300">
          Store coordinates are not configured yet
        </p>
        <p className="text-[11px] text-neutral-500 max-w-xs">
          Save store coordinates in Store Profile (or enter zone coordinates manually) to render radius circles on the interactive map.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-1.5">
      <div
        ref={containerRef}
        style={{ height, width: '100%' }}
        className={`rounded-2xl overflow-hidden border border-neutral-200 dark:border-neutral-800 z-0 relative ${
          onPickCoordinates ? 'cursor-crosshair' : ''
        } ${className}`}
      />
      {onPickCoordinates && (
        <p className="text-[11px] text-neutral-500">
          Tip: Click anywhere on the map to set exact coordinates.
        </p>
      )}
    </div>
  );
};
