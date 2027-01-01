import { describe, it, expect, beforeEach, vi } from 'vitest';
import { flushPromises } from '@vue/test-utils';
import { setActivePinia, createPinia } from 'pinia';
import { mountWithApp } from '@/test/mountApp';
import { useAuthStore } from '@/stores/authStore';
import AuthPrompt from './AuthPrompt.vue';

describe('AuthPrompt confirm password', () => {
  beforeEach(() => setActivePinia(createPinia()));

  async function mountSignup(confirm = '') {
    const { wrapper } = await mountWithApp(AuthPrompt, { global: { stubs: { transition: true } } });
    await wrapper.findAll('.tab')[1].trigger('click');
    await wrapper.find('#displayName').setValue('Jane');
    await wrapper.find('#email').setValue('jane@example.com');
    await wrapper.find('#password').setValue('secret-1');
    await wrapper.find('#confirmPassword').setValue(confirm);
    return wrapper;
  }

  it('shows the field only on the sign-up form', async () => {
    const { wrapper } = await mountWithApp(AuthPrompt);
    expect(wrapper.find('#confirmPassword').exists()).toBe(false);
    await wrapper.findAll('.tab')[1].trigger('click');
    expect(wrapper.find('#confirmPassword').exists()).toBe(true);
    wrapper.unmount();
  });

  it('asks for the confirmation when it is empty', async () => {
    const signup = vi.spyOn(useAuthStore(), 'signup');
    const wrapper = await mountSignup();
    await wrapper.find('form').trigger('submit');
    expect(wrapper.find('.error').text()).toBe('Please fill out all fields.');
    expect(wrapper.text()).toContain('Please confirm your password');
    expect(signup).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('blocks a mismatch and clears it when the password changes', async () => {
    const signup = vi.spyOn(useAuthStore(), 'signup');
    const wrapper = await mountSignup('secret-2');
    await wrapper.find('form').trigger('submit');
    expect(wrapper.text()).toContain('Passwords do not match');
    expect(wrapper.find('#confirmPassword').classes()).toContain('input-error');
    expect(wrapper.find('#confirmPassword').attributes('aria-invalid')).toBe('true');
    expect(wrapper.find('#confirmPasswordError').attributes('role')).toBe('alert');
    expect(signup).not.toHaveBeenCalled();

    await wrapper.find('#password').setValue('secret-2');
    expect(wrapper.find('#confirmPassword').classes()).not.toContain('input-error');
    expect(wrapper.find('#confirmPassword').attributes('aria-invalid')).not.toBe('true');
    expect(wrapper.find('#confirmPasswordError').exists()).toBe(false);
    wrapper.unmount();
  });

  it('signs up when the passwords match', async () => {
    const signup = vi.spyOn(useAuthStore(), 'signup').mockResolvedValue();
    const wrapper = await mountSignup('secret-1');
    await wrapper.find('form').trigger('submit');
    await flushPromises();
    expect(signup).toHaveBeenCalledWith('jane@example.com', 'secret-1', 'Jane');
    expect(wrapper.emitted('close')).toHaveLength(1);
    wrapper.unmount();
  });
});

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
