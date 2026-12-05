// components/PressableScale.tsx
//
// TouchableOpacity com uma leve micro-animação de escala ao toque
// (reanimated já é dependência do projeto, mas não era usado em nenhum
// componente real ainda). Encolhe no onPressIn, volta ao normal no
// onPressOut.
import React from 'react';
import { GestureResponderEvent, Pressable, StyleProp, ViewStyle } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

type Props = {
  style?: StyleProp<ViewStyle>;
  onPress?: (event: GestureResponderEvent) => void;
  onFocus?: () => void;
  onBlur?: () => void;
  focusable?: boolean;
  children: React.ReactNode;
};

export default function PressableScale({ style, onPress, onFocus, onBlur, focusable, children }: Props) {
  const scale = useSharedValue(1);
  const animatedStyle = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }));

  return (
    <Pressable
      focusable={focusable}
      onFocus={onFocus}
      onBlur={onBlur}
      onPress={onPress}
      // eslint-disable-next-line react-hooks/immutability -- SharedValue.value é mutável por design no Reanimated; a regra do React Compiler não reconhece esse padrão.
      onPressIn={() => { scale.value = withTiming(0.96, { duration: 100 }); }}
      // eslint-disable-next-line react-hooks/immutability -- idem.
      onPressOut={() => { scale.value = withTiming(1, { duration: 150 }); }}
    >
      <Animated.View style={[style, animatedStyle]}>{children}</Animated.View>
    </Pressable>
  );
}
