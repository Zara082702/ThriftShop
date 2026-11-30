import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Linking from 'expo-linking';
import * as WebBrowser from 'expo-web-browser';
import { Platform } from 'react-native';
import { supabase } from '../../lib/supabase';
import { logActivity } from './activityStore';
import type { PublicCustomer } from './shopStore';

WebBrowser.maybeCompleteAuthSession();

const SESSION_KEY = 'bt_current_customer'; // same key shopStore uses for "who is logged in"

// Turns the Google login into a customer account of the shop (created on the first login).
// Calls the database function app_google_login.
export async function completeGoogleLogin(): Promise<PublicCustomer | null> {
  try {
    const { data } = await supabase.auth.getSession();
    if (!data.session) return null;

    const { data: customer, error } = await supabase.rpc('app_google_login');
    if (error || !customer) return null;

    const c = customer as PublicCustomer;
    await AsyncStorage.setItem(SESSION_KEY, c.id);
    await logActivity('customer', c.username, 'Logged in with Google');
    return c;
  } catch {
    return null;
  }
}

// Starts the Google sign-in.
// Web: the page goes to Google and comes back, then completeGoogleLogin() finishes it on load.
// Phone: a Google window opens, and the customer is returned when it closes.
export async function signInWithGoogle(): Promise<{ ok: boolean; message?: string; customer?: PublicCustomer }> {
  try {
    if (Platform.OS === 'web') {
      const { error } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: { redirectTo: window.location.origin, queryParams: { prompt: 'select_account' } },
      });
      return error ? { ok: false, message: error.message } : { ok: true };
    }

    const redirectTo = Linking.createURL('/');
    const { data, error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo, skipBrowserRedirect: true, queryParams: { prompt: 'select_account' } },
    });
    if (error || !data?.url) return { ok: false, message: error?.message || 'Could not start Google sign-in.' };

    const result = await WebBrowser.openAuthSessionAsync(data.url, redirectTo);
    if (result.type !== 'success') return { ok: false, message: 'Google sign-in was cancelled.' };

    const fragment = result.url.split('#')[1] ?? result.url.split('?')[1] ?? '';
    const params = new URLSearchParams(fragment);
    const access_token = params.get('access_token');
    const refresh_token = params.get('refresh_token');
    if (!access_token || !refresh_token) return { ok: false, message: 'Google sign-in did not return a login.' };

    const { error: sessionError } = await supabase.auth.setSession({ access_token, refresh_token });
    if (sessionError) return { ok: false, message: sessionError.message };

    const customer = await completeGoogleLogin();
    return customer ? { ok: true, customer } : { ok: false, message: 'We could not finish your Google sign-in.' };
  } catch (e: any) {
    return { ok: false, message: e?.message || 'Google sign-in failed.' };
  }
}