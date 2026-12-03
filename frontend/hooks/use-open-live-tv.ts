// hooks/use-open-live-tv.ts
import { useAuth } from '@/contexts/AuthContext';
import { Href, useRouter } from 'expo-router';
import { useCallback } from 'react';

// Abrir TV ao vivo exige sessão — sem uma, manda para o login já com o
// redirect de volta pra cá. Usado pela navegação inferior e pelos chips de
// categoria da Home (ambos precisam do mesmo comportamento).
export function useOpenLiveTv(): () => void {
  const router = useRouter();
  const { session } = useAuth();

  return useCallback(() => {
    if (!session) {
      router.push({ pathname: '/auth', params: { redirect: '/iptv' } });
      return;
    }
    router.replace('/iptv' as Href);
  }, [router, session]);
}
