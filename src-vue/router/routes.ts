import type { NavigationGuardWithThis, RouteRecordRaw } from 'vue-router';
import { conferenceNameDefault } from '@/config/jitsiOptions';

// Jitsi room names are case-insensitive, so keep the URL (and API lookups) lowercase too.
const lowercaseRoomId: NavigationGuardWithThis<undefined> = (to) => {
  const id = String(to.params.id);
  const lower = id.toLowerCase();
  return id === lower || { name: to.name!, params: { id: lower }, query: to.query, hash: to.hash, replace: true };
};

const defaultRoomRedirect = () =>
  ({ name: 'session' as const, params: { id: conferenceNameDefault } });

const defaultEnterRedirect = () =>
  ({ name: 'enter' as const, params: { id: conferenceNameDefault } });

const defaultJoinRedirect = () =>
  ({ name: 'join' as const, params: { id: conferenceNameDefault } });

export const routes: RouteRecordRaw[] = [
  {
    path: '/',
    name: 'home',
    component: () => import('@/pages/HomePage.vue'),
  },
  { path: '/enter', redirect: defaultEnterRedirect },
  { path: '/enter/', redirect: defaultEnterRedirect },
  {
    path: '/enter/:id',
    name: 'enter',
    component: () => import('@/pages/EnterPage.vue'),
    props: true,
    beforeEnter: lowercaseRoomId,
  },
  { path: '/session', redirect: defaultRoomRedirect },
  { path: '/session/', redirect: defaultRoomRedirect },
  {
    path: '/session/:id',
    name: 'session',
    component: () => import('@/pages/SessionPage.vue'),
    props: true,
    beforeEnter: lowercaseRoomId,
  },
  /**
   * /join/:id — Eventyay entry point.
   * Receives ?token=<opaque> from the eventyay-loungemesh plugin,
   * validates access, then redirects to /session/:id.
   */
  { path: '/join', redirect: defaultJoinRedirect },
  { path: '/join/', redirect: defaultJoinRedirect },
  {
    path: '/join/:id',
    name: 'join',
    component: () => import('@/pages/JoinPage.vue'),
    props: true,
  },
  {
    path: '/m/:event/:room',
    name: 'public-meet',
    /* v8 ignore next */
    component: () => import('@/pages/PublicMeetPage.vue'),
    props: true,
  },
  {
    path: '/kicked',
    name: 'kicked',
    /* v8 ignore next */
    component: () => import('@/pages/KickedPage.vue'),
  },
  {
    path: '/:pathMatch(.*)*',
    name: 'not-found',
    /* v8 ignore next */
    component: () => import('@/pages/NotFoundPage.vue'),
  },
];
