import React, { useEffect, useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, Text, View } from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { Ionicons } from '@expo/vector-icons';
import type { RootStackParamList } from '../navigation/AppNavigator';
import { AppButton } from '../components/ui/AppButton';
import { theme } from '../theme';
import { useDatabase } from '../../db/useDatabase';
import { useAppSettings } from '../state/AppSettingsContext';
import { AiChatSheet } from '../components/ui/AiChatSheet';

const { spacing, border, typography, radii } = theme;

type Props = NativeStackScreenProps<RootStackParamList, 'IngredientDetailed'>;

type IngredientDetails = {
  name: string;
  formalName: string;
  summary: string;
  tags: Array<{
    id: number;
    name: string;
    color: string | null;
  }>;
};

export default function IngredientDetailed({ route, navigation }: Props) {
  const { colors } = useAppSettings();
  const styles = createStyles(colors.theme);
  const { ingredientId } = route.params;
  const { getIngredientProfile } = useDatabase();
  const [ingredient, setIngredient] = useState<IngredientDetails | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [chatVisible, setChatVisible] = useState(false);

  useEffect(() => {
    async function loadIngredient() {
      setLoading(true);
      setError(null);

      try {
        const profile = await getIngredientProfile(ingredientId);

        if (!profile) {
          setIngredient(null);
          setError('This ingredient could not be found.');
          return;
        }

        const description = profile.descriptions[0];
        const summary =
          description?.descriptionLong?.trim() ||
          description?.descriptionShort?.trim() ||
          'No summary is available for this ingredient yet.';

        setIngredient({
          name: profile.commonName ?? profile.formalName,
          formalName: profile.formalName,
          summary,
          tags: profile.tags,
        });
      } catch (loadError) {
        console.error('Failed to load ingredient details:', loadError);
        setIngredient(null);
        setError('Ingredient details could not be loaded.');
      } finally {
        setLoading(false);
      }
    }

    void loadIngredient();
  }, [ingredientId, getIngredientProfile]);

  if (loading) {
    return (
      <View style={styles.centeredState}>
        <ActivityIndicator color={colors.theme.primary} />
        <Text style={styles.stateText}>Loading ingredient...</Text>
      </View>
    );
  }

  if (!ingredient) {
    return (
      <View style={styles.centeredState}>
        <Text style={styles.stateText}>{error}</Text>
      </View>
    );
  }

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <View style={styles.header}>
        <Text style={styles.name}>{ingredient.name}</Text>
        <Text style={styles.formalName}>{ingredient.formalName}</Text>
      </View>

      <View style={[styles.section, styles.tagsSection]}>
        <View style={styles.tags}>
          <View style={styles.tagIcon}>
            <Ionicons name="pricetag-outline" size={18} color={colors.theme.secondary} />
          </View>
          {ingredient.tags.length > 0 ? (
            ingredient.tags.map((tag) => (
              <View key={tag.id} style={styles.tag}>
                <View
                  style={[
                    styles.tagColor,
                    { backgroundColor: tag.color ?? colors.theme.secondary },
                  ]}
                />
                <Text style={styles.tagText}>{tag.name}</Text>
              </View>
            ))
          ) : (
            <Text style={styles.emptyText}>No tags</Text>
          )}
        </View>
      </View>

      <View style={styles.section}>
        <Text style={styles.sectionTitle}>Description</Text>
        <Text style={styles.summary}>{ingredient.summary}</Text>
      </View>

      <View style={styles.actions}>
        <View style={styles.actionButton}>
          <AppButton
            label="Research/Sources"
            onPress={() => navigation.navigate('Sources', { ingredientId })}
          />
        </View>
        <View style={styles.actionButton}>
          <AppButton label="Ask AI" onPress={() => setChatVisible(true)} />
        </View>
      </View>

      <AiChatSheet
        visible={chatVisible}
        onClose={() => setChatVisible(false)}
        context={{
          ingredientId,
          ingredientName: ingredient.name,
          formalName: ingredient.formalName,
        }}
        suggestions={[
          `What are the main safety findings about ${ingredient.name}?`,
          `What risks are associated with ${ingredient.name}?`,
          `What does the research say about ${ingredient.name}?`,
        ]}
      />
    </ScrollView>
  );
}

const createStyles = (colors: import('../theme/colors').SemanticThemeColors) =>
  StyleSheet.create({
    container: {
      padding: spacing.md,
      paddingBottom: spacing.xl,
    },
    centeredState: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      gap: spacing.sm,
      padding: spacing.lg,
    },
    stateText: {
      color: colors.primaryAccent,
      fontSize: typography.fontSizes.medium,
      fontFamily: typography.fonts.body,
      textAlign: 'center',
    },
    header: {
      paddingTop: spacing.md,
      paddingBottom: spacing.xs,
    },
    name: {
      color: colors.text,
      fontSize: typography.fontSizes.display,
      fontFamily: typography.fonts.heading,
      fontWeight: typography.fontWeights.bold,
    },
    formalName: {
      marginTop: spacing.xs,
      color: colors.primaryAccent,
      fontSize: typography.fontSizes.medium,
      fontFamily: typography.fonts.body,
    },
    section: {
      paddingVertical: spacing.lg,
    },
    tagsSection: {
      paddingTop: spacing.sm,
      borderBottomWidth: border.medium,
      borderBottomColor: colors.primary,
    },
    sectionTitle: {
      marginBottom: spacing.sm,
      color: colors.primary,
      fontSize: typography.fontSizes.large,
      fontFamily: typography.fonts.heading,
      fontWeight: typography.fontWeights.bold,
    },
    tags: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      alignItems: 'center',
      gap: spacing.sm,
    },
    tagIcon: {
      width: 28,
      height: 28,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: colors.content,
      borderRadius: radii.full,
    },
    tag: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.xs,
      paddingVertical: spacing.xs,
      paddingHorizontal: spacing.sm,
      backgroundColor: colors.content,
      borderRadius: radii.full,
    },
    tagColor: {
      width: 8,
      height: 8,
      borderRadius: radii.full,
    },
    tagText: {
      color: colors.text,
      fontSize: typography.fontSizes.small,
      fontFamily: typography.fonts.body,
    },
    emptyText: {
      color: colors.primaryAccent,
      fontSize: typography.fontSizes.small,
      fontFamily: typography.fonts.body,
    },
    summary: {
      color: colors.text,
      fontSize: typography.fontSizes.medium,
      fontFamily: typography.fonts.body,
      lineHeight: typography.fontSizes.medium * typography.lineHeights.normal,
    },
    actions: {
      marginTop: spacing.lg,
      flexDirection: 'row',
      gap: spacing.sm,
    },
    actionButton: {
      flex: 1,
    },
  });
