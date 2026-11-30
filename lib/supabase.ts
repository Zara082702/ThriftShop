import AsyncStorage from '@react-native-async-storage/async-storage';
import { createClient } from '@supabase/supabase-js';
import { Platform } from 'react-native';
import 'react-native-url-polyfill/auto';

const supabaseUrl = 'https://gqftjulwzigvsjgqvzjj.supabase.co';
const supabaseAnonKey = 'sb_publishable_suZ1rXw2ZjwkEyFpii12QQ_6P_CbwMq';

const hasWindow = typeof window !== 'undefined';

export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  auth: {
    ...(hasWindow ? { storage: AsyncStorage } : {}),
    persistSession: hasWindow,
    autoRefreshToken: hasWindow,
    // on the web, Google sends the person back to the page with the login in the address
    detectSessionInUrl: hasWindow && Platform.OS === 'web',
  },
});
