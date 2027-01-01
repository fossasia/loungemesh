import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { useSessionFeaturesStore } from '@/stores/sessionFeaturesStore';
import SavedModerators from './SavedModerators.vue';

const reply = (body: unknown, status = 200) => ({ ok: status < 400, status, json: async () => body });
const list = (...names: string[]) => reply({ moderators: names.map((name) => ({ id: `id-${name}`, name })) });

describe('SavedModerators', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    setActivePinia(createPinia());
    useSessionFeaturesStore().currentRoomName = 'demo room';
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => vi.unstubAllGlobals());

  it('removes a moderator and reloads the list', async () => {
    fetchMock.mockResolvedValueOnce(list('Alice', 'Bob')).mockResolvedValueOnce(reply({})).mockResolvedValueOnce(list('Bob'));
    const wrapper = mount(SavedModerators);
    await flushPromises();
    await wrapper.find('[aria-label="Remove Alice as moderator"]').trigger('click');
    await flushPromises();
    expect(fetchMock.mock.calls[1][0]).toBe('/api/meetings/state/demo%20room/access/moderators/remove');
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({ id: 'id-Alice' });
    expect(wrapper.findAll('.row span').map((name) => name.text())).toEqual(['Bob']);
  });

  it('refreshes when a permission has been saved', async () => {
    fetchMock.mockResolvedValueOnce(list()).mockResolvedValueOnce(list('Alice'));
    const wrapper = mount(SavedModerators);
    await flushPromises();
    expect(wrapper.find('.savedModerators').exists()).toBe(false);
    useSessionFeaturesStore().savedModeratorsVersion += 1;
    await flushPromises();
    expect(wrapper.text()).toContain('Alice');
  });

  it('tells the host when removing fails and keeps the person listed', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    fetchMock.mockResolvedValueOnce(list('Alice')).mockResolvedValueOnce(reply({}, 500));
    const wrapper = mount(SavedModerators);
    await flushPromises();
    await wrapper.find('.removeBtn').trigger('click');
    await flushPromises();
    expect(wrapper.find('[role="alert"]').text()).toContain('Could not remove');
    expect(wrapper.text()).toContain('Alice');
    logged.mockRestore();
  });

  it('shows nothing when the list cannot be loaded', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    fetchMock.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(reply({}, 403));
    const wrapper = mount(SavedModerators);
    await flushPromises();
    useSessionFeaturesStore().savedModeratorsVersion += 1;
    await flushPromises();
    expect(wrapper.find('.savedModerators').exists()).toBe(false);
    expect(logged).toHaveBeenCalledTimes(1);
    logged.mockRestore();
  });
});
