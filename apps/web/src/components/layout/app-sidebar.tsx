import { Button } from "@rallycaststv/ui/components/button";
import { cn } from "@rallycaststv/ui/lib/utils";
import { Link, useRouterState } from "@tanstack/react-router";
import { LogIn, PanelLeftClose, PanelLeftOpen, UserPlus } from "lucide-react";

import UserMenu from "@/components/user-menu";
import { authClient } from "@/lib/auth-client";
import { useProfile } from "@/lib/hooks";

import {
  accountNavItems,
  adminNavItems,
  discoverNavItems,
  organizerNavItems,
} from "./nav-items";

const exactActivePaths = new Set(["/", "/u/organizer"]);

const NavSection = ({
  collapsed,
  items,
  label,
}: {
  collapsed: boolean;
  items:
    | typeof discoverNavItems
    | typeof accountNavItems
    | typeof organizerNavItems
    | typeof adminNavItems;
  label: string;
}) => (
  <div className="space-y-1.5">
    {collapsed ? (
      <p className="sr-only">{label}</p>
    ) : (
      <p className="text-primary px-2 text-xs font-semibold">{label}</p>
    )}
    <div className="space-y-0.5">
      {items.map(({ icon: Icon, label: itemLabel, to }) => (
        <Link
          key={to}
          to={to}
          title={collapsed ? itemLabel : undefined}
          activeOptions={{ exact: exactActivePaths.has(to) }}
          className={cn(
            "text-sidebar-foreground/86 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground flex h-8 items-center gap-2 rounded-md px-2 text-sm transition-colors",
            collapsed && "justify-center px-0"
          )}
          activeProps={{
            className:
              "bg-sidebar-accent text-sidebar-accent-foreground [&_svg]:text-sidebar-accent-foreground",
          }}
        >
          <Icon className="text-primary size-4" />
          {collapsed ? null : <span className="truncate">{itemLabel}</span>}
        </Link>
      ))}
    </div>
  </div>
);

const SidebarAuthButtons = ({ collapsed }: { collapsed: boolean }) => (
  <div
    className={cn(
      "flex gap-1.5",
      collapsed ? "flex-col items-center" : "flex-col"
    )}
  >
    <Link
      to="/login"
      search={{ mode: "signup" }}
      className={collapsed ? "" : "w-full"}
      title={collapsed ? "Sign Up" : undefined}
    >
      <Button
        className={cn(
          "bg-primary text-brand-yellow hover:bg-primary/95 w-full rounded-md font-semibold shadow-sm transition-all",
          collapsed ? "size-8 p-0" : "h-8"
        )}
        variant="default"
      >
        {collapsed ? <UserPlus className="size-4" /> : <span>Sign Up</span>}
      </Button>
    </Link>
    <Link
      to="/login"
      search={{ mode: "signin" }}
      className={collapsed ? "" : "w-full"}
      title={collapsed ? "Sign In" : undefined}
    >
      <Button
        className={cn(
          "border-sidebar-border hover:bg-sidebar-accent hover:text-sidebar-accent-foreground w-full rounded-md",
          collapsed ? "size-8 p-0" : "h-8"
        )}
        variant="outline"
      >
        {collapsed ? <LogIn className="size-4" /> : <span>Sign In</span>}
      </Button>
    </Link>
  </div>
);

export default function AppSidebar({
  collapsed,
  onToggle,
}: {
  collapsed: boolean;
  onToggle: () => void;
}) {
  const { data: session } = authClient.useSession();
  const { data: profileData } = useProfile();
  const profile = profileData?.profile;
  const isOrganizer = profile?.isOrganizer ?? false;
  const isPlatformAdmin = profileData?.isPlatformAdmin ?? false;
  // On organizer pages the Organizer Tools section leads, so it is never
  // pushed below the fold on short (≈900px) desktop viewports.
  const pathname = useRouterState({
    select: (state) => state.location.pathname,
  });
  const organizerFirst =
    isOrganizer &&
    (pathname.startsWith("/u/organizer") || pathname.endsWith("/manage"));
  const organizerSection =
    session && isOrganizer ? (
      <NavSection
        collapsed={collapsed}
        items={organizerNavItems}
        label="Organizer Tools"
      />
    ) : null;

  return (
    <aside
      className={cn(
        "border-sidebar-border bg-sidebar sticky top-0 hidden h-svh shrink-0 self-start border-r transition-[width] duration-200 md:flex md:flex-col",
        collapsed ? "w-16" : "w-56"
      )}
    >
      <div
        className={cn(
          "border-sidebar-border flex h-(--header-height) items-center border-b",
          collapsed ? "justify-center px-0" : "gap-2 px-3"
        )}
      >
        <Button
          aria-label="Toggle sidebar"
          size="icon-sm"
          variant="ghost"
          onClick={onToggle}
        >
          {collapsed ? (
            <PanelLeftOpen className="size-4" />
          ) : (
            <PanelLeftClose className="size-4" />
          )}
        </Button>
        <Link
          to="/"
          className={cn(
            "flex shrink-0 items-center transition-opacity hover:opacity-85",
            collapsed ? "hidden" : "h-7 w-auto"
          )}
        >
          <img src="/logo.svg?v=3" alt="RallyCasts" className="h-full w-auto" />
        </Link>
      </div>

      <div className="flex-1 space-y-6 overflow-y-auto px-2 py-4">
        {organizerFirst ? organizerSection : null}
        <NavSection
          collapsed={collapsed}
          items={discoverNavItems}
          label="Discover"
        />
        {session && (
          <NavSection
            collapsed={collapsed}
            items={accountNavItems}
            label="Your Account"
          />
        )}
        {organizerFirst ? null : organizerSection}
        {session && isPlatformAdmin && (
          <NavSection
            collapsed={collapsed}
            items={adminNavItems}
            label="Platform"
          />
        )}
      </div>
      <div className="border-sidebar-border border-t p-2">
        {session ? (
          <UserMenu collapsed={collapsed} />
        ) : (
          <SidebarAuthButtons collapsed={collapsed} />
        )}
      </div>
    </aside>
  );
}
