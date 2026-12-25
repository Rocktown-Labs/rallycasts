import { Button } from "@rallycaststv/ui/components/button";
import { Copy, QrCode, RefreshCw } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { renderSVG } from "uqr";

import type { LeagueSession } from "@/lib/hooks/use-league-operations";
import {
  useCheckInTokenForSession,
  useIssueCheckInToken,
  useRevokeCheckInToken,
} from "@/lib/hooks/use-league-operations";
import { useSiteOrigin } from "@/lib/hooks/use-site-origin";
import { formatSessionWhen, leagueOpsErrorMessage } from "@/lib/league-ops";

import { toastOpsError } from "../ops-ui";
import { copyText } from "../share-league-button";

/**
 * Renders a QR code as inline SVG. Generated on the device, so the
 * check-in token never leaves the browser for a third-party QR service.
 */
export const qrCodeDataUrl = (value: string) =>
  `data:image/svg+xml;charset=utf-8,${encodeURIComponent(
    renderSVG(value, { border: 2, ecc: "M" })
  )}`;

export const QrCodeImage = ({
  label,
  value,
}: {
  label: string;
  value: string;
}) => {
  const src = useMemo(() => qrCodeDataUrl(value), [value]);
  return <img alt={label} className="block size-full" src={src} />;
};

export const QrCodeCard = ({
  leagueId,
  session,
  timeZone,
}: {
  leagueId: string;
  session: LeagueSession;
  timeZone: string | null | undefined;
}) => {
  const origin = useSiteOrigin();
  const [confirmRotate, setConfirmRotate] = useState(false);
  const closed =
    session.status === "completed" || session.status === "cancelled";
  const token = useCheckInTokenForSession(
    leagueId,
    session.id,
    session.checkInTokenActive && !closed
  );
  const issue = useIssueCheckInToken(leagueId);
  const revoke = useRevokeCheckInToken(leagueId);
  const onError = toastOpsError;
  const url = token.data?.token ? `${origin}${token.data.path}` : null;

  if (closed) {
    return null;
  }

  return (
    <section
      aria-label="Check-in QR code"
      className="border-border bg-card space-y-4 rounded-lg border p-5"
    >
      <div className="space-y-1">
        <h2 className="text-base font-bold">Player QR code</h2>
        <p className="text-muted-foreground text-sm">
          Put this on a screen or print it. Players scan it to check themselves
          in.
        </p>
      </div>
      {url ? (
        <>
          <div
            className="border-border mx-auto w-full max-w-60 rounded-lg border bg-white p-3"
            data-testid="qr-plate"
          >
            <QrCodeImage label="Check-in QR code" value={url} />
          </div>
          <p className="text-muted-foreground text-center text-xs break-all">
            {url}
          </p>
          {token.data?.expiresAt ? (
            <p className="text-muted-foreground text-center text-xs">
              Works until {formatSessionWhen(token.data.expiresAt, timeZone)}
            </p>
          ) : null}
          <div className="flex flex-wrap justify-center gap-2">
            <Button
              onClick={async () => {
                const ok = await copyText(url);
                if (ok) {
                  toast.success("Check-in link copied");
                } else {
                  toast.error("Couldn't copy the link");
                }
              }}
              size="sm"
              variant="outline"
            >
              <Copy aria-hidden className="size-3.5" /> Copy link
            </Button>
            {confirmRotate ? (
              <Button
                disabled={issue.isPending}
                onClick={() =>
                  issue.mutate(
                    { rotate: true, sessionId: session.id },
                    {
                      onError,
                      onSuccess: () => {
                        setConfirmRotate(false);
                        toast.success(
                          "New code ready. The old one stopped working."
                        );
                      },
                    }
                  )
                }
                size="sm"
                variant="destructive"
              >
                Replace code
              </Button>
            ) : (
              <Button
                onClick={() => setConfirmRotate(true)}
                size="sm"
                variant="ghost"
              >
                <RefreshCw aria-hidden className="size-3.5" /> New code
              </Button>
            )}
            <Button
              disabled={revoke.isPending}
              onClick={() =>
                revoke.mutate(session.id, {
                  onError,
                  onSuccess: () => toast.success("QR code turned off"),
                })
              }
              size="sm"
              variant="ghost"
            >
              Turn off
            </Button>
          </div>
        </>
      ) : (
        <div className="space-y-3 text-center">
          {token.isFetching ? (
            <div className="bg-muted mx-auto size-48 animate-pulse rounded-lg" />
          ) : (
            <Button
              disabled={issue.isPending}
              onClick={() =>
                issue.mutate(
                  { rotate: false, sessionId: session.id },
                  { onError }
                )
              }
            >
              <QrCode aria-hidden className="size-4" /> Show QR code
            </Button>
          )}
          {token.error ? (
            <p className="text-destructive text-sm" role="alert">
              {leagueOpsErrorMessage(token.error)}
            </p>
          ) : null}
        </div>
      )}
    </section>
  );
};
