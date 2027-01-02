import { describe, it, expect, beforeEach } from 'vitest';
import { setActivePinia, createPinia } from 'pinia';
import { mountWithApp } from '@/test/mountApp';
import AuthPrompt from './AuthPrompt.vue';

describe('AuthPrompt password visibility', () => {
  beforeEach(() => setActivePinia(createPinia()));

  it.each(['Sign In', 'Create Account'])('toggles the password on the %s form', async (tabName) => {
    const { wrapper } = await mountWithApp(AuthPrompt);
    const tab = wrapper.findAll('.tab').find((t) => t.text() === tabName)!;
    await tab.trigger('click');

    const input = wrapper.find<HTMLInputElement>('#password');
    const toggle = wrapper.find('.passwordToggle');
    await input.setValue('secret');
    expect(input.attributes('type')).toBe('password');
    expect(toggle.attributes('aria-label')).toBe('Show password');

    await toggle.trigger('click');
    expect(input.attributes('type')).toBe('text');
    expect(input.element.value).toBe('secret');
    expect(toggle.attributes('aria-label')).toBe('Hide password');

    await toggle.trigger('click');
    expect(input.attributes('type')).toBe('password');
    wrapper.unmount();
  });
});
