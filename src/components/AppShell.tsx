"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { BellRing, Bell, Building2, CalendarDays, Inbox, ListChecks, LogOut, Phone, Receipt, Send, Settings, Sparkles, UserCog, Users, type LucideIcon, MapPinOff, Timer, PhoneMissed, PhoneOff, HeartPulse, Upload } from "lucide-react";
import { Sidebar, SidebarContent, SidebarFooter, SidebarGroup, SidebarGroupContent, SidebarGroupLabel, SidebarHeader, SidebarInset, SidebarMenu, SidebarMenuBadge, SidebarMenuButton, SidebarMenuItem, SidebarProvider, SidebarTrigger } from "@/components/ui/sidebar";
import { PresenceSwitch } from "@/components/PresenceSwitch";
import { TooltipProvider } from "@/components/ui/tooltip";
import { api, clearToken, getToken } from "@/lib/client";

type Item = { label: string; icon: LucideIcon; href?: string; adminOnly?: boolean; staffOnly?: boolean };
// Items without an href are planned screens: shown greyed out so nobody clicks into nothing.
const MAIN: Item[] = [
  { label: "Leads", icon: Inbox, href: "/" },
  { label: "Phone", icon: Phone, href: "/phone", staffOnly: true },
  { label: "AI Review", icon: Sparkles },
  { label: "Referrals", icon: Send },
  { label: "Attorneys", icon: Users, href: "/attorneys" },
  { label: "Follow-ups", icon: ListChecks, href: "/follow-ups" },
  { label: "Alerts", icon: BellRing, href: "/alerts" },
  { label: "Billing", icon: Receipt, href: "/billing", adminOnly: true },
  { label: "Calendar", icon: CalendarDays },
];
const TEAM: Item[] = [
  { label: "Speed to lead", icon: Timer, href: "/reports/speed", adminOnly: true },
  { label: "System health", icon: HeartPulse, href: "/ops", adminOnly: true },
  { label: "Ad conversions", icon: Upload, href: "/reports/conversions", adminOnly: true },
  { label: "Calls", icon: PhoneMissed, href: "/calls", staffOnly: true },
  { label: "Coverage gaps", icon: MapPinOff, href: "/gaps", adminOnly: true },
  { label: "Do not contact", icon: PhoneOff, href: "/dnc", adminOnly: true },
  { label: "Staff", icon: UserCog, href: "/staff", adminOnly: true },
  { label: "Settings", icon: Settings, href: "/account/password" },
  { label: "Firm portal (demo)", icon: Building2, href: "/practice" },
];

/** Column 1: brand, navigation and who is signed in. Wraps every screen except sign-in, the account set-up screens (password, two-step, reset) and the firm portal. */
export default function AppShell({ children }: { children: React.ReactNode }) {
  const path = usePathname();
  const router = useRouter();
  const [me, setMe] = useState<{ role?: string; name?: string }>({});
  const [fresh, setFresh] = useState(0);
  const [unread, setUnread] = useState(0);
  const bare = path === "/sign-in" || path === "/account/reset" || path === "/account/password" || path === "/account/two-factor" || path.startsWith("/practice"); // firm users never see the staff shell

  useEffect(() => {
    if (bare || !getToken()) return;
    void api<{ role?: string; name?: string }>("/api/v1/me").then((r) => { if (r.status === 200) setMe(r.data); });
    void api<{ leads?: unknown[] }>("/api/v1/leads?status=new").then((r) => setFresh(r.data.leads?.length ?? 0));
    void api<{ unread?: { count: number }[] }>("/api/v1/followups").then((r) => setUnread(r.data.unread?.reduce((n, t) => n + t.count, 0) ?? 0));
  }, [bare, path]);

  if (bare) return <>{children}</>;

  const menu = (items: Item[]) => (
    <SidebarMenu>
      {items.filter((i) => (!i.adminOnly || me.role === "admin") && (!i.staffOnly || me.role === "admin" || me.role === "agent")).map(({ label, icon: Icon, href }) => (
        <SidebarMenuItem key={label}>
          {href ? (
            <SidebarMenuButton asChild isActive={href === "/" ? path === "/" || path.startsWith("/leads") : path.startsWith(href)}>
              <Link href={href}><Icon /><span>{label}</span></Link>
            </SidebarMenuButton>
          ) : (
            <><SidebarMenuButton disabled><Icon /><span>{label}</span></SidebarMenuButton><SidebarMenuBadge className="text-muted-foreground">soon</SidebarMenuBadge></>
          )}
        </SidebarMenuItem>
      ))}
    </SidebarMenu>
  );

  return (
    <TooltipProvider>
      <SidebarProvider style={{ "--sidebar-width": "17rem" } as React.CSSProperties}>
        <Sidebar className="print:hidden">
          <SidebarHeader className="pt-safe">
            <div className="flex min-h-11 items-center gap-1 px-2">
              <span className="mr-auto font-semibold tracking-tight">FaultFreeClaims</span>
              <Link href={unread ? "/follow-ups" : "/?status=new"} aria-label={`${fresh} new leads, ${unread} new messages`} className="relative flex size-9 pointer-coarse:size-11 max-md:size-11 items-center justify-center rounded-lg hover:bg-sidebar-accent">
                <Bell className="size-4" />
                {fresh + unread > 0 && <span className="absolute -top-0.5 -right-0.5 rounded-full bg-red-600 px-1 font-mono text-[10px] font-semibold text-white">{fresh + unread > 99 ? "99+" : fresh + unread}</span>}
              </Link>
              <SidebarTrigger />
            </div>
            <PresenceSwitch className="w-full px-1" />
          </SidebarHeader>
          <SidebarContent>
            <SidebarGroup><SidebarGroupContent>{menu(MAIN)}</SidebarGroupContent></SidebarGroup>
            <SidebarGroup><SidebarGroupLabel>Team</SidebarGroupLabel><SidebarGroupContent>{menu(TEAM)}</SidebarGroupContent></SidebarGroup>
          </SidebarContent>
          <SidebarFooter className="pb-safe">
            <div className="flex items-center gap-2 px-2 pb-1">
              <div className="mr-auto min-w-0"><p className="truncate text-sm font-medium">{me.name || "…"}</p><p className="text-xs text-muted-foreground capitalize">{me.role}</p></div>
              <button onClick={() => { clearToken(); router.replace("/sign-in"); }} aria-label="Sign out" className="flex size-9 items-center justify-center rounded-lg hover:bg-sidebar-accent"><LogOut className="size-4" /></button>
            </div>
          </SidebarFooter>
        </Sidebar>
        <SidebarInset className="min-w-0">{children}</SidebarInset>
      </SidebarProvider>
    </TooltipProvider>
  );
}
