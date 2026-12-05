import { useAuth } from '@/contexts/AuthContext';
import { useOpenLiveTv } from '@/hooks/use-open-live-tv';
import { Ionicons } from '@expo/vector-icons';
import { Href, useRouter } from 'expo-router';
import React, { useState } from 'react';
import { StyleSheet, Text, TouchableOpacity, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

type MainRoute = 'home' | 'iptv' | 'downloads' | 'account';
type NavItemProps = {
  active: boolean;
  icon: React.ComponentProps<typeof Ionicons>['name'];
  label: string;
  onPress: () => void;
  largeScreen: boolean;
};

function NavItem({ active, icon, label, onPress, largeScreen }: NavItemProps) {
  const [focused, setFocused] = useState(false);
  return (
    <TouchableOpacity
      focusable
      accessibilityRole="tab"
      accessibilityState={{ selected: active }}
      style={[styles.item, largeScreen && styles.itemLarge, focused && styles.itemFocused]}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      onPress={onPress}
    >
      <Ionicons name={icon} size={largeScreen ? 28 : 23} color={active ? '#e50914' : '#8e8e93'} />
      <Text style={[styles.label, largeScreen && styles.labelLarge, active && styles.activeLabel]} numberOfLines={1}>{label}</Text>
    </TouchableOpacity>
  );
}

export default function MainBottomNav({ active }: { active: MainRoute }) {
  const router = useRouter();
  const { width } = useWindowDimensions();
  const largeScreen = width >= 900;
  const insets = useSafeAreaInsets();
  const { session } = useAuth();
  const openLiveTv = useOpenLiveTv();

  const navItem = (tab: MainRoute, icon: React.ComponentProps<typeof Ionicons>['name'], label: string, onPress: () => void) => (
    <NavItem largeScreen={largeScreen} active={active === tab} icon={icon} label={label} onPress={onPress} />
  );

  return (
    <View style={[styles.bar, largeScreen && styles.barLarge, { paddingBottom: Math.max(insets.bottom, largeScreen ? 16 : 10) }]}>
      {navItem('home', 'home-outline', 'Início', () => router.replace('/'))}
      {navItem('iptv', 'tv-outline', 'TV ao vivo', openLiveTv)}
      {navItem('downloads', 'download-outline', 'Transferências', () => router.replace('/downloads' as Href))}
      {navItem('account', 'person-outline', session ? 'Meu' : 'Entrar', () => router.push('/auth' as Href))}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { flexDirection: 'row', alignItems: 'flex-start', backgroundColor: '#111113', borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: '#38383a', paddingTop: 10, paddingHorizontal: 4 },
  barLarge: { maxWidth: 1600, width: '100%', alignSelf: 'center', paddingHorizontal: 20, paddingTop: 12 },
  item: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 4, minHeight: 50, borderRadius: 12, paddingVertical: 4 },
  itemLarge: { minHeight: 64, gap: 5, paddingVertical: 8 },
  itemFocused: { backgroundColor: '#29292d', borderWidth: 2, borderColor: '#f2f2f4' },
  label: { color: '#8e8e93', fontSize: 11, fontWeight: '600' },
  labelLarge: { fontSize: 14 },
  activeLabel: { color: '#fff' },
});
