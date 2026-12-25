import React, { useMemo } from "react";
import { Text, View } from "react-native";
import Svg, { Path, Rect } from "react-native-svg";
import { encode } from "uqr";

import { PrimaryButton, GhostButton } from "@/components/leagues/ops-ui";

const QUIET_ZONE = 2;
// Match the web origin the QR points at. A staging build can set
// EXPO_PUBLIC_SITE_URL so its codes point at the staging site, not production.
const CHECK_IN_ORIGIN =
  process.env.EXPO_PUBLIC_SITE_URL?.replace(/\/$/u, "") ||
  "https://rallycasts.com";

/** Full check-in URL for the server's relative `path`. */
export const buildCheckInUrl = (path: string) =>
  `${CHECK_IN_ORIGIN}${path.startsWith("/") ? path : `/${path}`}`;

/**
 * Builds one SVG path for every dark module. Generated on the device, so the
 * token never goes to a third-party QR service.
 */
export const buildQrPath = (value: string) => {
  const { data, size } = encode(value, { ecc: "M" });
  const total = size + QUIET_ZONE * 2;
  let d = "";
  data.forEach((row, y) => {
    row.forEach((dark, x) => {
      if (dark) {
        d += `M${x + QUIET_ZONE} ${y + QUIET_ZONE}h1v1h-1z`;
      }
    });
  });
  return { d, total };
};

export const CheckInQrCard = ({
  expiresLabel,
  onNewCode,
  onTurnOff,
  path,
  pending = false,
}: {
  expiresLabel: string | null;
  onNewCode: () => void;
  onTurnOff: () => void;
  path: string;
  pending?: boolean;
}) => {
  const url = buildCheckInUrl(path);
  const { d, total } = useMemo(() => buildQrPath(url), [url]);

  return (
    <View className="items-center rounded-2xl border border-border bg-surface p-4">
      <View className="rounded-xl bg-white p-2">
        <Svg
          accessibilityLabel="Check-in QR code"
          height={220}
          viewBox={`0 0 ${total} ${total}`}
          width={220}
        >
          <Rect fill="#ffffff" height={total} width={total} x={0} y={0} />
          <Path d={d} fill="#000000" />
        </Svg>
      </View>
      <Text className="mt-3 text-center text-xs text-muted">
        {expiresLabel
          ? `Players scan this to check in. Expires ${expiresLabel}.`
          : "Players scan this to check in."}
      </Text>
      <View className="mt-3 w-full flex-row gap-2">
        <View className="flex-1">
          <GhostButton
            disabled={pending}
            label="New code"
            onPress={onNewCode}
          />
        </View>
        <View className="flex-1">
          <GhostButton
            destructive
            disabled={pending}
            label="Turn off"
            onPress={onTurnOff}
          />
        </View>
      </View>
    </View>
  );
};

export const CheckInQrOpenButton = ({
  onPress,
  pending,
}: {
  onPress: () => void;
  pending: boolean;
}) => (
  <PrimaryButton
    label="Open check-in QR"
    loading={pending}
    onPress={onPress}
  />
);
