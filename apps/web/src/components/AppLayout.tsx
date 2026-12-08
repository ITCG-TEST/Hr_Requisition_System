/**
 * The frame around every signed-in page: ITCG logo, menu, signed-in user.
 *
 * The menu shows only what this person may use (from their permissions),
 * so an employee never sees Manager or HR sections. Later levels add their
 * items to NAV_SECTIONS.
 */
import {
  ChartColumn,
  Briefcase,
  ChevronLeft,
  ChevronRight,
  CalendarClock,
  ClipboardCheck,
  Database,
  FilePlus2,
  FileSpreadsheet,
  LayoutDashboard,
  ListChecks,
  LogOut,
  Mail,
  Megaphone,
  Menu,
  ScrollText,
  Settings,
  ShieldCheck,
  UserCheck,
  UserCog,
  UserPlus,
  Users,
  X,
  type LucideIcon,
} from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, Outlet, useLocation } from 'react-router';
import type {
  HrQueueItem,
  HrReferral,
  ManagerQueueItem,
  Page,
  Permission,
  VerificationItem,
} from '@hr/shared';
import { useAuth, useCurrentUser } from '../auth/AuthProvider';
import { api } from '../lib/api';
import { cn } from '../lib/utils';
import { Button } from './ui/button';

interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  permission: Permission;
  /** Further permissions the item needs (all of them). */
  alsoNeeds?: Permission[];
  end?: boolean;
  /** Show a count next to the item (e.g. requisitions waiting for this manager). */
  badge?: 'managerPending' | 'hrPending' | 'newReferrals' | 'toVerify';
}

export const NAV_SECTIONS: { title: string; items: NavItem[] }[] = [
  {
    title: 'My work',
    items: [
      {
        to: '/',
        label: 'My dashboard',
        icon: LayoutDashboard,
        permission: 'requisition.view_own',
        end: true,
      },
      {
        to: '/requisitions/new',
        label: 'Raise requisition',
        icon: FilePlus2,
        permission: 'requisition.create',
        end: true,
      },
    ],
  },
  {
    title: 'Referrals',
    items: [
      {
        to: '/opportunities',
        label: 'Open opportunities',
        icon: Megaphone,
        permission: 'vacancy.view_published',
      },
      {
        to: '/referrals',
        label: 'My referrals',
        icon: UserPlus,
        permission: 'referral.view_own',
      },
    ],
  },
  {
    title: 'Manager',
    items: [
      {
        to: '/approvals',
        label: 'Approvals',
        icon: ClipboardCheck,
        permission: 'requisition.manager_queue',
        badge: 'managerPending',
      },
    ],
  },
  {
    title: 'HR',
    items: [
      {
        to: '/hr-approvals',
        label: 'HR approvals',
        icon: ShieldCheck,
        permission: 'requisition.hr_queue',
        badge: 'hrPending',
      },
      {
        to: '/recruitment',
        label: 'Recruitment',
        icon: Briefcase,
        permission: 'recruitment.manage',
      },
      {
        to: '/referrals/manage',
        label: 'Manage referrals',
        icon: Users,
        permission: 'referral.manage',
        badge: 'newReferrals',
      },
      {
        to: '/referrals/timeline',
        label: 'Referral timeline',
        icon: CalendarClock,
        permission: 'referral.view_timeline',
      },
    ],
  },
  {
    title: 'Recruitment data',
    items: [
      {
        to: '/candidates',
        label: 'Recruitment data',
        icon: Database,
        permission: 'candidate.manage',
      },
      {
        to: '/reports',
        label: 'Reports',
        icon: ChartColumn,
        permission: 'report.view',
      },
      {
        to: '/imports',
        label: 'Imports',
        icon: FileSpreadsheet,
        permission: 'import.manage',
      },
      {
        to: '/verification',
        label: 'Verification',
        icon: UserCheck,
        permission: 'import.manage',
        alsoNeeds: ['candidate.manage', 'candidate.view_confidential'],
        badge: 'toVerify',
      },
    ],
  },
  {
    title: 'Settings',
    items: [
      {
        to: '/admin/users',
        label: 'Users',
        icon: UserCog,
        permission: 'admin.users',
      },
      {
        to: '/lists',
        label: 'Lists',
        icon: ListChecks,
        permission: 'admin.recruitment_lists',
      },
      {
        to: '/admin/settings',
        label: 'Company settings',
        icon: Settings,
        permission: 'admin.settings',
      },
      {
        to: '/admin/templates',
        label: 'Email templates',
        icon: Mail,
        permission: 'admin.templates',
      },
      {
        to: '/admin/audit',
        label: 'Audit log',
        icon: ScrollText,
        permission: 'audit.view',
      },
    ],
  },
];

const NARROW_KEY = 'hr.menuNarrow';

const VERIFIER: Permission[] = ['import.manage', 'candidate.manage', 'candidate.view_confidential'];

export function AppLayout() {
  const user = useCurrentUser();
  const { can, signOut, state } = useAuth();
  const [menuOpen, setMenuOpen] = useState(false);
  // Words hidden in the menu (computers only); remembered in this browser.
  const [narrow, setNarrow] = useState(() => {
    try {
      return localStorage.getItem(NARROW_KEY) === '1';
    } catch {
      return false;
    }
  });
  const toggleNarrow = () =>
    setNarrow((now) => {
      try {
        localStorage.setItem(NARROW_KEY, now ? '0' : '1');
      } catch {
        // Storage may be blocked: the choice then lasts until the page is reloaded.
      }
      return !now;
    });
  const isDev = state.status === 'signedIn' && state.mode === 'dev';

  const managerPending = useQuery({
    queryKey: ['requisitions', 'manager-queue', 'pending', 'count'],
    queryFn: () =>
      api<Page<ManagerQueueItem>>('/requisitions/manager-queue?filter=pending&pageSize=1'),
    enabled: can('requisition.manager_queue'),
    select: (page) => page.total,
  });
  const hrPending = useQuery({
    queryKey: ['requisitions', 'hr-queue', 'pending', 'count'],
    queryFn: () => api<Page<HrQueueItem>>('/requisitions/hr-queue?filter=pending&pageSize=1'),
    enabled: can('requisition.hr_queue'),
    select: (page) => page.total,
  });
  const newReferrals = useQuery({
    queryKey: ['hr-referrals', 'new', 'count'],
    queryFn: () => api<Page<HrReferral>>('/referrals/manage?status=SUBMITTED&pageSize=1'),
    enabled: can('referral.manage'),
    select: (page) => page.total,
  });
  const verifier = VERIFIER.every(can);
  const toVerify = useQuery({
    queryKey: ['verification', 'count'],
    queryFn: () => api<Page<VerificationItem>>('/verification?status=PENDING&pageSize=1'),
    enabled: verifier,
    select: (page) => page.total,
  });
  const badges = {
    toVerify: toVerify.data ?? 0,
    managerPending: managerPending.data ?? 0,
    hrPending: hrPending.data ?? 0,
    newReferrals: newReferrals.data ?? 0,
  };

  const sections = NAV_SECTIONS.map((s) => ({
    ...s,
    items: s.items.filter((i) => can(i.permission) && (i.alsoNeeds ?? []).every(can)),
  })).filter((s) => s.items.length > 0);

  // The closest match only: on /referrals/manage, "My referrals" (/referrals) is not current.
  const { pathname } = useLocation();
  const currentItem = sections
    .flatMap((s) => s.items)
    .filter((i) => pathname === i.to || (!i.end && pathname.startsWith(`${i.to}/`)))
    .sort((a, b) => b.to.length - a.to.length)[0]?.to;

  return (
    <div className="min-h-screen md:flex">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-50 focus:rounded focus:bg-surface focus:px-3 focus:py-2"
      >
        Skip to content
      </a>

      {/* Phone/tablet: top bar with a menu button */}
      <header className="flex items-center justify-between border-b border-border bg-surface px-4 py-3 md:hidden">
        <img src="/itcg-logo.png" alt="ITCG" className="h-7 w-auto" />
        <Button
          variant="ghost"
          size="sm"
          aria-expanded={menuOpen}
          aria-controls="main-menu"
          onClick={() => setMenuOpen((o) => !o)}
        >
          {menuOpen ? <X aria-hidden /> : <Menu aria-hidden />}
          Menu
        </Button>
      </header>

      {/* The menu, with the arrow on its edge that hides or shows the words (computers). */}
      <div className="relative md:sticky md:top-0 md:h-screen md:shrink-0">
        <nav
          id="main-menu"
          aria-label="Main menu"
          className={cn(
            'h-full flex-col gap-6 bg-gradient-to-b from-sidebar to-sidebar-deep py-6 text-white md:flex md:overflow-y-auto md:transition-[width] md:duration-200',
            narrow ? 'px-4 md:w-20 md:px-3' : 'px-4 md:w-68',
            menuOpen ? 'flex' : 'hidden',
          )}
        >
          {/* The white ITCG logo straight on the navy menu; only the emblem when narrow. */}
          {narrow ? (
            <img
              src="/itcg-emblem-white.png"
              alt="ITCG"
              className="mx-auto hidden size-10 md:block"
            />
          ) : (
            <img
              src="/itcg-logo-white.png"
              alt="ITCG Delivering Technology"
              className="mx-2 hidden h-10 w-auto self-start md:block"
            />
          )}
          {sections.map((section) => (
            <div key={section.title} className="flex flex-col gap-1">
              <p
                className={cn(
                  'mx-2 mb-1 text-xs font-semibold tracking-wider text-sidebar-muted uppercase',
                  narrow && 'md:sr-only',
                )}
              >
                {section.title}
              </p>
              {narrow ? (
                <span
                  aria-hidden="true"
                  className="mx-auto mb-1 hidden h-px w-8 bg-white/25 md:block"
                />
              ) : null}
              {section.items.map((item) => (
                <Link
                  key={item.to}
                  to={item.to}
                  title={narrow ? item.label : undefined}
                  aria-current={item.to === currentItem ? 'page' : undefined}
                  onClick={() => setMenuOpen(false)}
                  className={cn(
                    'relative flex min-h-11 items-center gap-3 rounded-xl px-3 text-[15px] transition-colors',
                    narrow && 'md:justify-center md:px-0',
                    item.to === currentItem
                      ? 'bg-sidebar-active font-semibold text-sidebar-active-ink shadow-sm'
                      : 'text-white hover:bg-sidebar-hover',
                  )}
                >
                  <item.icon className="size-[18px] shrink-0" aria-hidden />
                  <span className={cn('flex-1', narrow && 'md:sr-only')}>{item.label}</span>
                  {item.badge && badges[item.badge] > 0 ? (
                    <span
                      className={cn(
                        'min-w-6 rounded-full px-1.5 text-center text-xs leading-5 font-semibold',
                        narrow &&
                          'md:absolute md:top-0.5 md:right-0.5 md:min-w-5 md:px-1 md:text-[10px] md:leading-4',
                        item.to === currentItem
                          ? 'bg-sidebar-active-ink text-white'
                          : 'bg-white text-sidebar-active-ink',
                      )}
                    >
                      {badges[item.badge]}
                      <span className="sr-only"> waiting</span>
                    </span>
                  ) : null}
                </Link>
              ))}
            </div>
          ))}

          <div className="mt-auto flex flex-col gap-2">
            <div
              title={
                narrow
                  ? `${user.fullName}${user.designation ? `, ${user.designation}` : ''}`
                  : undefined
              }
              className={cn(
                'flex items-center gap-3 rounded-xl bg-sidebar-card p-3',
                narrow && 'md:justify-center md:p-2',
              )}
            >
              <span
                aria-hidden="true"
                className="flex size-10 shrink-0 items-center justify-center rounded-full bg-white text-sm font-bold text-sidebar-active-ink"
              >
                {initials(user.fullName)}
              </span>
              <span className={cn('flex min-w-0 flex-col', narrow && 'md:sr-only')}>
                <span className="truncate text-sm font-semibold">{user.fullName}</span>
                <span className="truncate text-[13px] text-sidebar-muted">
                  {user.designation ?? user.employeeCode}
                </span>
              </span>
            </div>
            <button
              type="button"
              onClick={() => signOut()}
              title={narrow ? (isDev ? 'Sign out · switch test user' : 'Sign out') : undefined}
              className={cn(
                'flex min-h-10 items-center gap-3 rounded-xl px-3 text-sm font-medium text-white hover:bg-sidebar-hover',
                narrow && 'md:justify-center md:px-0',
              )}
            >
              <LogOut aria-hidden className="size-4 shrink-0" />
              <span className={cn(narrow && 'md:sr-only')}>
                {isDev ? 'Sign out · switch test user' : 'Sign out'}
              </span>
            </button>
          </div>
        </nav>
        <button
          type="button"
          aria-controls="main-menu"
          aria-expanded={!narrow}
          aria-label={narrow ? 'Show the menu words' : 'Hide the menu words'}
          title={narrow ? 'Show the menu words' : 'Hide the menu words'}
          onClick={toggleNarrow}
          className="absolute top-9 -right-3.5 z-10 hidden size-7 items-center justify-center rounded-full border border-border bg-surface text-sidebar shadow-md transition-colors hover:bg-primary-soft md:flex"
        >
          {narrow ? (
            <ChevronRight aria-hidden className="size-4" />
          ) : (
            <ChevronLeft aria-hidden className="size-4" />
          )}
        </button>
      </div>

      <main id="main" className="min-w-0 flex-1 px-4 py-6 sm:px-8 md:py-8">
        {isDev ? (
          <p className="mb-4 inline-block rounded-md bg-warning-soft px-2.5 py-1 text-xs font-semibold text-warning-ink">
            Development mode · signed in as test user {user.employeeCode}
          </p>
        ) : null}
        <Outlet />
      </main>
    </div>
  );
}

/** "Helee Patel" → "HP". */
function initials(name: string) {
  const parts = name.trim().split(/\s+/);
  return (
    (parts[0]?.[0] ?? '') + (parts.length > 1 ? (parts.at(-1)?.[0] ?? '') : '')
  ).toUpperCase();
}
