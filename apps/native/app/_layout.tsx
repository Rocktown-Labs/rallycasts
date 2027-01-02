import "@/polyfills";
import "@/global.css";
// Registers the background park geofence task at startup.
import "@/lib/background-geofence";
import { QueryClientProvider } from "@tanstack/react-query";
import {
  DarkTheme,
  DefaultTheme,
  Stack,
  ThemeProvider,
} from "expo-router";
import { StatusBar } from "expo-status-bar";
import { HeroUINativeProvider, useThemeColor } from "heroui-native";
import React from "react";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { KeyboardProvider } from "react-native-keyboard-controller";

import {
  AppThemeProvider,
  useAppTheme,
} from "@/contexts/app-theme-context";
import { usePushNotifications } from "@/lib/hooks/use-push-notifications";
import { queryClient } from "@/lib/query-client";

export const unstable_settings = {
  initialRouteName: "(tabs)",
};

function NavigationTheme({ children }: { children: React.ReactNode }) {
  const { isDark } = useAppTheme();
  const background = useThemeColor("background");
  const foreground = useThemeColor("foreground");
  const border = useThemeColor("border");
  const primary = useThemeColor("accent");
  const baseTheme = isDark ? DarkTheme : DefaultTheme;

  const theme = {
    ...baseTheme,
    colors: {
      ...baseTheme.colors,
      background,
      border,
      card: background,
      primary,
      text: foreground,
    },
  };

  return (
    <ThemeProvider value={theme}>
      <StatusBar style={isDark ? "light" : "dark"} />
      {children}
    </ThemeProvider>
  );
}

function StackLayout() {
  const bg = useThemeColor("background");
  const fg = useThemeColor("foreground");

  return (
    <Stack
      screenOptions={{
        // Plain chevron: the default label shows raw route names like "(tabs)".
        headerBackButtonDisplayMode: "minimal",
        headerStyle: {
          backgroundColor: bg,
        },
        headerTintColor: fg,
        headerTitleStyle: {
          fontWeight: "700",
        },
        contentStyle: {
          backgroundColor: bg,
        },
      }}
    >
      <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
      <Stack.Screen
        name="notifications"
        options={{
          headerShown: false,
        }}
      />
      <Stack.Screen
        name="u/casts"
        options={{
          headerShown: false,
        }}
      />
      <Stack.Screen
        name="u/casts/[id]"
        options={{
          headerShown: false,
        }}
      />
      <Stack.Screen
        name="u/casts/new"
        options={{
          headerShown: false,
        }}
      />
      <Stack.Screen
        name="videos/[id]/clips"
        options={{
          headerShown: false,
        }}
      />
      <Stack.Screen
        name="u/challenges"
        options={{
          headerShown: false,
        }}
      />
      <Stack.Screen
        name="u/analytics"
        options={{
          headerShown: false,
        }}
      />
      <Stack.Screen
        name="u/caster"
        options={{
          headerShown: false,
        }}
      />
      <Stack.Screen
        name="u/caster/[id]"
        options={{
          headerShown: false,
        }}
      />
      <Stack.Screen
        name="u/settings"
        options={{
          headerShown: false,
        }}
      />
      <Stack.Screen
        name="u/studio"
        options={{
          headerShown: false,
        }}
      />
      <Stack.Screen
        name="u/studio/videos/[id]"
        options={{
          headerShown: false,
        }}
      />
      <Stack.Screen
        name="account"
        options={{
          presentation: "modal",
          title: "My Account",
        }}
      />
      <Stack.Screen
        name="u/me"
        options={{
          title: "Player Dashboard",
        }}
      />
      <Stack.Screen
        name="u/live"
        options={{
          animation: "slide_from_bottom",
          gestureEnabled: false,
          headerShown: false,
          presentation: "fullScreenModal",
        }}
      />
      <Stack.Screen
        name="u/upload"
        options={{
          title: "Upload a video",
        }}
      />
      <Stack.Screen
        name="u/matches"
        options={{
          title: "My Matches",
        }}
      />
      <Stack.Screen
        name="u/organizer"
        options={{
          title: "Organizer Dashboard",
        }}
      />
      <Stack.Screen
        name="u/organizer/leagues/index"
        options={{
          title: "Leagues & Ladders",
        }}
      />
      <Stack.Screen
        name="u/organizer/leagues/new"
        options={{
          title: "New League",
        }}
      />
      <Stack.Screen
        name="u/organizer/leagues/[id]"
        options={{
          title: "Manage League",
        }}
      />
      <Stack.Screen
        name="u/organizer/leagues/[id]/matchups"
        options={{
          title: "Game Day Matchups",
        }}
      />
      <Stack.Screen
        name="u/organizer/leagues/[id]/standings"
        options={{
          title: "Standings",
        }}
      />
      <Stack.Screen
        name="u/organizer/leagues/[id]/playoffs"
        options={{
          title: "1-Click Playoffs",
        }}
      />
      <Stack.Screen
        name="u/organizer/tournaments/index"
        options={{
          title: "Your Events & Brackets",
        }}
      />
      <Stack.Screen
        name="u/organizer/tournaments/new"
        options={{
          title: "Host an Event",
        }}
      />
      <Stack.Screen
        name="u/organizer/tournaments/[id]"
        options={{
          title: "Match Desk",
        }}
      />
      <Stack.Screen
        name="u/organizer/organizations"
        options={{
          title: "Organizations",
        }}
      />
      <Stack.Screen
        name="u/organizer/payments"
        options={{
          title: "Stripe Payouts",
        }}
      />
      <Stack.Screen
        name="leagues/index"
        options={{
          title: "Leagues & Ladders",
        }}
      />
      <Stack.Screen
        name="leagues/[id]"
        options={{
          title: "League Details",
        }}
      />
      <Stack.Screen
        name="leagues/[id]/matches/[matchupId]"
        options={{
          title: "Match Details",
        }}
      />
      <Stack.Screen
        name="videos/[id]"
        options={{
          title: "Match Highlights",
        }}
      />
      <Stack.Screen
        name="live/[id]"
        options={{
          title: "RallyCasts Live",
        }}
      />
      <Stack.Screen
        name="players/[username]"
        options={{
          title: "Player Profile",
        }}
      />
      <Stack.Screen
        name="sign-in"
        options={{
          headerShown: false,
        }}
      />
      <Stack.Screen
        name="sign-up"
        options={{
          headerShown: false,
        }}
      />
      <Stack.Screen
        name="you"
        options={{
          headerShown: false,
        }}
      />
      <Stack.Screen
        name="messages/[id]"
        options={{
          headerShown: false,
        }}
      />
      <Stack.Screen
        name="comments/[id]"
        options={{
          headerShown: false,
          presentation: "formSheet",
          sheetAllowedDetents: [0.5, 1.0],
          sheetGrabberVisible: true,
        }}
      />
      <Stack.Screen
        name="events/[id]"
        options={{
          title: "Tournament Details",
        }}
      />
      <Stack.Screen
        name="events/[id]/bracket"
        options={{
          title: "Live Bracket",
        }}
      />
      <Stack.Screen
        name="venues/[id]"
        options={{
          title: "Court Details",
        }}
      />
      <Stack.Screen
        name="modal"
        options={{ presentation: "modal", title: "Modal" }}
      />
      <Stack.Screen name="+not-found" options={{ title: "Not Found" }} />
    </Stack>
  );
}

function PushNotificationsBridge() {
  usePushNotifications();
  return null;
}

export default function Layout() {
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <KeyboardProvider>
        <QueryClientProvider client={queryClient}>
          <AppThemeProvider>
            <HeroUINativeProvider>
              <PushNotificationsBridge />
              <NavigationTheme>
                <StackLayout />
              </NavigationTheme>
            </HeroUINativeProvider>
          </AppThemeProvider>
        </QueryClientProvider>
      </KeyboardProvider>
    </GestureHandlerRootView>
  );
}
