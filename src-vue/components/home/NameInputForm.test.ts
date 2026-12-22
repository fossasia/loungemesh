import { describe, it, expect, beforeEach } from 'vitest';
import { setActivePinia, createPinia } from 'pinia';
import { mountWithApp } from '@/test/mountApp';
import { conferenceNameDefault } from '@/config/jitsiOptions';
import NameInputForm from './NameInputForm.vue';

describe('NameInputForm', () => {
  beforeEach(() => setActivePinia(createPinia()));

  it('emits display name and trimmed session name', async () => {
    const { wrapper } = await mountWithApp(NameInputForm);
    const inputs = wrapper.findAll('input[type="text"]');
    await inputs[0].setValue('Alex');
    await inputs[1].setValue('  my-room  ');
    await wrapper.find('form').trigger('submit');
    expect(wrapper.emitted('submit')?.[0]).toEqual([
      { displayName: 'Alex', sessionName: 'my-room' },
    ]);
    wrapper.unmount();
  });

  it('does not emit when session name is empty after trim', async () => {
    const { wrapper } = await mountWithApp(NameInputForm);
    const inputs = wrapper.findAll('input[type="text"]');
    await inputs[1].setValue('   ');
    await wrapper.find('form').trigger('submit');
    expect(wrapper.emitted('submit')).toBeUndefined();
    wrapper.unmount();
  });

  it('does not emit and shows an error when session name contains a slash', async () => {
    const { wrapper } = await mountWithApp(NameInputForm);
    const inputs = wrapper.findAll('input[type="text"]');
    await inputs[0].setValue('Alex');
    await inputs[1].setValue('team/sync');
    await wrapper.find('form').trigger('submit');
    expect(wrapper.emitted('submit')).toBeUndefined();
    expect(wrapper.text()).toContain("Session name can't contain /");

    wrapper.unmount();
  });

  it('does not emit when username is empty', async () => {
    const { wrapper } = await mountWithApp(NameInputForm);
    const inputs = wrapper.findAll('input[type="text"]');
    await inputs[1].setValue('my-room');
    await wrapper.find('form').trigger('submit');
    expect(wrapper.emitted('submit')).toBeUndefined();
    wrapper.unmount();
  });

  it('pre-populates display name when user is authenticated', async () => {
    const { useAuthStore } = await import('@/stores/authStore');
    const auth = useAuthStore();
    auth.isAuthenticated = true;
    auth.user = { displayName: 'Authenticated User', email: 'a@b.com' } as any;

    const { wrapper } = await mountWithApp(NameInputForm);
    const inputs = wrapper.findAll('input[type="text"]');
    expect((inputs[0].element as HTMLInputElement).value).toBe('Authenticated User');
    wrapper.unmount();
  });
});
