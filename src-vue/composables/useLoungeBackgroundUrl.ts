import { computed, ref, watch, type MaybeRefOrGetter, toValue } from 'vue';
import { useSessionFeaturesStore } from '@/stores/sessionFeaturesStore';

/** Host floorplan plus optional Eventyay event background. */
export function useLoungeBackgroundUrl(eventIdentifier?: MaybeRefOrGetter<string | undefined>) {
  const features = useSessionFeaturesStore();
  const eventBackgroundUrl = ref('');
  let fetchSeq = 0;

  watch(
    () => toValue(eventIdentifier),
    async (id, _prev, onCleanup) => {
      const seq = ++fetchSeq;
      const controller = new AbortController();
      onCleanup(() => controller.abort());
      eventBackgroundUrl.value = '';
      if (!id) return;
      const base = (import.meta.env.VITE_EVENTYAY_API_BASE as string | undefined)?.trim();
      if (!base) return;
      try {
        const res = await fetch(
          `${base.replace(/\/$/, '')}/v1/events/${encodeURIComponent(id)}/loungemesh`,
          {
            headers: { Accept: 'application/vnd.api+json' },
            signal: controller.signal,
          },
        );
        if (!res.ok || seq !== fetchSeq) return;
        const data = await res.json();
        if (seq !== fetchSeq) return;
        const url = data?.data?.attributes?.['bg-img-url']?.toString?.();
        if (url) eventBackgroundUrl.value = url;
      } catch {
        /* optional background or aborted stale request */
      }
    },
    { immediate: true },
  );

  return computed(() => features.gridBackgroundUrl || eventBackgroundUrl.value);
}
