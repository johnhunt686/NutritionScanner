import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Keyboard,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { theme } from '../../theme';
import { useAppSettings, vibrateIfEnabled } from '../../state/AppSettingsContext';
import { aiChatService, type AiChatContext } from '../../services/AiChatService';

const { radii, spacing, border, typography } = theme;

type ChatMessage = {
  id: number;
  role: 'user' | 'assistant';
  text: string;
};

type AiChatSheetProps = {
  visible: boolean;
  onClose: () => void;
  context: AiChatContext;
  suggestions: string[];
};

export function AiChatSheet({ visible, onClose, context, suggestions }: AiChatSheetProps) {
  const { colors, settings } = useAppSettings();
  const insets = useSafeAreaInsets();
  const styles = createStyles(colors.theme);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [keyboardVisible, setKeyboardVisible] = useState(false);
  const nextMessageId = useRef(1);
  const scrollRef = useRef<ScrollView>(null);

  useEffect(() => {
    if (!visible) setDraft('');
  }, [visible]);

  useEffect(() => {
    const showSubscription = Keyboard.addListener('keyboardDidShow', () => {
      setKeyboardVisible(true);
    });
    const hideSubscription = Keyboard.addListener('keyboardDidHide', () => {
      setKeyboardVisible(false);
    });

    return () => {
      showSubscription.remove();
      hideSubscription.remove();
    };
  }, []);

  const close = () => {
    vibrateIfEnabled(settings.vibrations);
    onClose();
  };

  const send = async (message: string) => {
    const trimmed = message.trim();
    if (!trimmed || sending) return;

    vibrateIfEnabled(settings.vibrations);
    setMessages((current) => [
      ...current,
      { id: nextMessageId.current++, role: 'user', text: trimmed },
    ]);
    setDraft('');
    setSending(true);

    try {
      const response = await aiChatService.send({
        context,
        message: trimmed,
      });
      setMessages((current) => [
        ...current,
        { id: nextMessageId.current++, role: 'assistant', text: response },
      ]);
    } catch (error) {
      setMessages((current) => [
        ...current,
        {
          id: nextMessageId.current++,
          role: 'assistant',
          text:
            error instanceof Error
              ? error.message
              : 'The AI service is unavailable. Please try again.',
        },
      ]);
    } finally {
      setSending(false);
      requestAnimationFrame(() => scrollRef.current?.scrollToEnd({ animated: true }));
    }
  };

  return (
    <Modal
      transparent
      animationType="slide"
      visible={visible}
      onRequestClose={close}
      presentationStyle="overFullScreen"
      statusBarTranslucent
      navigationBarTranslucent
    >
      <KeyboardAvoidingView
        style={styles.overlay}
        behavior={Platform.OS === 'android' ? 'height' : 'padding'}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Close AI chat"
          style={styles.backdrop}
          onPress={close}
        />
        <View style={[styles.sheet, keyboardVisible && styles.sheetWithKeyboard]}>
          <View style={styles.handle} />
          <View style={styles.header}>
            <View style={styles.headerCopy}>
              <View style={styles.titleRow}>
                <View style={styles.aiIcon}>
                  <Ionicons name="sparkles" size={18} color={colors.theme.primary} />
                </View>
                <Text style={styles.title}>Ask AI</Text>
              </View>
              <Text style={styles.context} numberOfLines={1}>
                {context.ingredientName}
              </Text>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Close AI chat"
              style={styles.closeButton}
              onPress={close}
              hitSlop={8}
            >
              <Ionicons name="close" size={22} color={colors.theme.primaryAccent} />
            </Pressable>
          </View>

          <ScrollView
            ref={scrollRef}
            style={styles.messages}
            contentContainerStyle={styles.messagesContent}
            keyboardShouldPersistTaps="handled"
          >
            {messages.length === 0 ? (
              <View>
                <Text style={styles.promptTitle}>Try asking</Text>
                <View style={styles.suggestions}>
                  {suggestions.map((suggestion) => (
                    <Pressable
                      key={suggestion}
                      accessibilityRole="button"
                      style={styles.suggestion}
                      onPress={() => void send(suggestion)}
                    >
                      <Text style={styles.suggestionText}>{suggestion}</Text>
                      <Ionicons name="arrow-forward" size={16} color={colors.theme.primary} />
                    </Pressable>
                  ))}
                </View>
              </View>
            ) : (
              messages.map((message) => (
                <View
                  key={message.id}
                  style={[
                    styles.message,
                    message.role === 'user' ? styles.userMessage : styles.assistantMessage,
                  ]}
                >
                  {message.role === 'assistant' ? (
                    <View style={styles.assistantLabel}>
                      <Ionicons name="sparkles" size={14} color={colors.theme.primary} />
                      <Text style={styles.assistantLabelText}>AI</Text>
                    </View>
                  ) : null}
                  <Text
                    style={[
                      styles.messageText,
                      message.role === 'assistant' && styles.assistantMessageText,
                    ]}
                  >
                    {message.text}
                  </Text>
                </View>
              ))
            )}
            {sending ? (
              <View style={[styles.message, styles.assistantMessage, styles.loadingMessage]}>
                <ActivityIndicator size="small" color={colors.theme.primary} />
                <Text style={styles.loadingText}>Preparing response...</Text>
              </View>
            ) : null}
          </ScrollView>

          <View style={[styles.composer, { paddingBottom: Math.max(spacing.lg, insets.bottom) }]}>
            <TextInput
              style={styles.input}
              value={draft}
              onChangeText={setDraft}
              placeholder={`Ask about ${context.ingredientName}`}
              placeholderTextColor={colors.theme.primaryAccent}
              multiline
              maxLength={1000}
              accessibilityLabel="Ask AI about this ingredient"
              editable={!sending}
            />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Send question"
              style={[styles.sendButton, (!draft.trim() || sending) && styles.sendButtonDisabled]}
              onPress={() => void send(draft)}
              disabled={!draft.trim() || sending}
            >
              <Ionicons
                name="arrow-up"
                size={20}
                color={
                  !draft.trim() || sending ? colors.theme.primaryAccent : colors.theme.background
                }
              />
            </Pressable>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const createStyles = (colors: import('../../theme/colors').SemanticThemeColors) =>
  StyleSheet.create({
    overlay: {
      flex: 1,
      justifyContent: 'flex-end',
      backgroundColor: colors.overlay,
    },
    backdrop: {
      ...StyleSheet.absoluteFill,
    },
    sheet: {
      height: '68%',
      maxHeight: 680,
      backgroundColor: colors.surface,
      borderTopLeftRadius: radii.large,
      borderTopRightRadius: radii.large,
      borderWidth: border.thin,
      borderBottomWidth: 0,
      borderColor: colors.border,
      overflow: 'hidden',
    },
    sheetWithKeyboard: {
      height: '90%',
    },
    handle: {
      alignSelf: 'center',
      width: 44,
      height: 4,
      marginTop: spacing.sm,
      marginBottom: spacing.xs,
      borderRadius: radii.full,
      backgroundColor: colors.primaryAccent,
      opacity: 0.55,
    },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.sm,
    },
    headerCopy: {
      flex: 1,
    },
    titleRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.xs,
    },
    aiIcon: {
      width: 30,
      height: 30,
      alignItems: 'center',
      justifyContent: 'center',
      borderRadius: radii.full,
      backgroundColor: colors.content,
    },
    title: {
      color: colors.text,
      fontFamily: typography.fonts.heading,
      fontSize: typography.fontSizes.large,
      fontWeight: typography.fontWeights.bold,
    },
    context: {
      marginTop: 2,
      marginLeft: 38,
      color: colors.primaryAccent,
      fontFamily: typography.fonts.body,
      fontSize: typography.fontSizes.small,
    },
    closeButton: {
      width: 40,
      height: 40,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: colors.content,
      borderRadius: radii.full,
    },
    messages: {
      flex: 1,
    },
    messagesContent: {
      padding: spacing.md,
      gap: spacing.sm,
    },
    promptTitle: {
      marginBottom: spacing.sm,
      color: colors.primary,
      fontFamily: typography.fonts.heading,
      fontSize: typography.fontSizes.medium,
      fontWeight: typography.fontWeights.bold,
    },
    suggestions: {
      gap: spacing.sm,
    },
    suggestion: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: spacing.sm,
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.sm,
      backgroundColor: colors.background,
      borderWidth: border.thin,
      borderColor: `${colors.primary}55`,
      borderRadius: radii.medium,
    },
    suggestionText: {
      flex: 1,
      color: colors.text,
      fontFamily: typography.fonts.body,
      fontSize: typography.fontSizes.medium,
    },
    message: {
      maxWidth: '86%',
      borderRadius: radii.medium,
      padding: spacing.sm,
    },
    userMessage: {
      alignSelf: 'flex-end',
      backgroundColor: colors.primary,
      borderBottomRightRadius: 4,
    },
    assistantMessage: {
      alignSelf: 'flex-start',
      backgroundColor: colors.content,
      borderBottomLeftRadius: 4,
    },
    assistantLabel: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      marginBottom: 4,
    },
    assistantLabelText: {
      color: colors.primary,
      fontFamily: typography.fonts.heading,
      fontSize: typography.fontSizes.small,
      fontWeight: typography.fontWeights.bold,
    },
    messageText: {
      color: colors.background,
      fontFamily: typography.fonts.body,
      fontSize: typography.fontSizes.medium,
      lineHeight: typography.fontSizes.medium * typography.lineHeights.normal,
    },
    assistantMessageText: {
      color: colors.text,
    },
    loadingMessage: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.sm,
    },
    loadingText: {
      color: colors.primaryAccent,
      fontFamily: typography.fonts.body,
      fontSize: typography.fontSizes.small,
    },
    composer: {
      flexDirection: 'row',
      alignItems: 'flex-end',
      gap: spacing.sm,
      padding: spacing.md,
      paddingBottom: spacing.lg,
      borderTopWidth: border.thin,
      borderTopColor: colors.border,
      backgroundColor: colors.surface,
    },
    input: {
      flex: 1,
      minHeight: 44,
      maxHeight: 100,
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.sm,
      color: colors.text,
      backgroundColor: colors.background,
      borderWidth: border.thin,
      borderColor: `${colors.primary}55`,
      borderRadius: radii.medium,
      fontFamily: typography.fonts.body,
      fontSize: typography.fontSizes.medium,
    },
    sendButton: {
      width: 44,
      height: 44,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: colors.primary,
      borderRadius: radii.full,
    },
    sendButtonDisabled: {
      backgroundColor: colors.content,
    },
  });
