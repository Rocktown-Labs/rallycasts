import { useQueryClient } from "@tanstack/react-query";
import * as Linking from "expo-linking";
import * as Notifications from "expo-notifications";
import { useRouter } from "expo-router";
import { useEffect } from "react";

import { authClient } from "@/lib/auth-client";
import { isNativeNotificationHref } from "@/lib/notification-routes";
import {
  registerForPushNotifications,
  unregisterPushNotifications,
} from "@/lib/push-notifications";

const WEB_ORIGIN = "https://rallycasts.com";

const openNotificationHref = (
  href: string,
  push: ReturnType<typeof useRouter>["push"]
) => {
  if (isNativeNotificationHref(href)) {
    push(href as never);
    return;
  }
  void Linking.openURL(`${WEB_ORIGIN}${href}`);
};

/**
 * Wires Expo push registration to the auth session and routes notification
 * taps into the app. Mount once, inside the root layout.
 */
export const usePushNotifications = () => {
  const queryClient = useQueryClient();
  const router = useRouter();
  const { data: session, isPending } = authClient.useSession();
  const userId = session?.user?.id;

  useEffect(() => {
    if (isPending) {
      return;
    }
    if (userId) {
      void registerForPushNotifications();
    } else {
      void unregisterPushNotifications();
    }
  }, [isPending, userId]);

  useEffect(() => {
    const received = Notifications.addNotificationReceivedListener(() => {
      void queryClient.invalidateQueries({ queryKey: ["notifications"] });
    });
    const response = Notifications.addNotificationResponseReceivedListener(
      (event) => {
        const href = event.notification.request.content.data?.href;
        if (typeof href === "string" && href.startsWith("/")) {
          openNotificationHref(href, router.push);
        }
        void queryClient.invalidateQueries({ queryKey: ["notifications"] });
      }
    );

    return () => {
      received.remove();
      response.remove();
    };
  }, [queryClient, router.push]);
};
