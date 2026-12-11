import React, { useEffect, useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, Text, View } from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { Ionicons } from '@expo/vector-icons';
import type { RootStackParamList } from '../navigation/AppNavigator';
import { IngredientResult, type IngredientResultTag } from '@/components/ui/IngredientResult';
import { theme } from '../theme';
import { useDatabase } from '../../db/useDatabase';
import { parseIngredients } from '../utils/parseIngredients';
import { useAppSettings } from '../state/AppSettingsContext';

const { spacing, border, typography, radii } = theme;
const showUnmatched = false;

type Props = NativeStackScreenProps<RootStackParamList, 'ScanResult'>;
type Result = {
  id: number;
  name: string;
  description: string;
  tags: IngredientResultTag[];
  matched: boolean;
  alerted: boolean;
  alerts: string[];
};

export default function ScanResult({ route, navigation }: Props) {
  const { colors } = useAppSettings();
  const styles = createStyles(colors.theme);
  const scannedText = route.params?.scannedText;
  const { searchIngredientsByName, getIngredientProfile, getPreferences } = useDatabase();

  const [results, setResults] = useState<Result[]>([]);
  const [loading, setLoading] = useState(true);
  const [responseTime, setResponseTime] = useState<number | null>(null);

  useEffect(() => {
    async function loadResults() {
      const startTime = Date.now();
      setResponseTime(null);
      // parseIngredients handles commas inside parentheses, "and/or",
      // and shared suffixes like "corn, canola, and sunflower oil".
      const segments = parseIngredients((scannedText ?? '').replace(/^ingredients:\s*/i, ''));

      setLoading(true);

      try {
        const preferences = await getPreferences();
        const activePreferences = preferences.filter((preference) => preference.alert);

        const databaseResults: Result[] = await Promise.all(
          segments.map(async (segment, index) => {
            const matches = await searchIngredientsByName(segment.name);
            const ingredient = matches[0];

            if (!ingredient) {
              return {
                id: -(index + 1),
                name: segment.name,
                description: segment.parent
                  ? `Not found in the database (in ${segment.parent})`
                  : 'Not found in the database',
                tags: [],
                matched: false,
                alerted: false,
                alerts: [],
              };
            }

            const profile = await getIngredientProfile(ingredient.id);

            const ingredientPreference = activePreferences.find(
              (preference) => preference.ingredientId === ingredient.id,
            );
            const tagPreferences = activePreferences.filter((preference) =>
              profile?.tags.some((tag) => tag.id === preference.tagId),
            );
            const alerts = [
              ...(ingredientPreference ? [ingredient.commonName ?? ingredient.formalName] : []),
              ...tagPreferences
                .map((preference) => preference.tagName)
                .filter((name): name is string => name !== null),
            ];

            return {
              id: ingredient.id,
              name: ingredient.commonName ?? ingredient.formalName,
              description: profile?.descriptions[0]?.descriptionShort ?? 'No Description',
              tags: profile?.tags ?? [],
              matched: true,
              alerted: alerts.length > 0,
              alerts,
            };
          }),
        );

        // The same ingredient can appear twice (e.g. as a parent and again
        // as a child), so drop repeats of matched ingredients.
        const seen = new Set<number>();
        const unique = databaseResults.filter((result) => {
          if (result.id < 0) return true; // unmatched ids are already unique
          if (seen.has(result.id)) return false;
          seen.add(result.id);
          return true;
        });
        unique.sort((a, b) => {
          if (a.alerted == b.alerted) {
            return 0;
          }
          return a.alerted ? -1 : 1;
        });

        setResults(unique);
        const endTime = Date.now();
        setResponseTime(endTime - startTime);
      } catch (error) {
        console.error('Failed to load from database', error);
        setResults([]);
      } finally {
        setLoading(false);
      }
    }
    void loadResults();
  }, [scannedText, searchIngredientsByName, getIngredientProfile]);

  const matchedCount = results.filter((result) => result.matched).length;
  const unmatchedCount = results.length - matchedCount;
  const alertedCount = results.filter((result) => result.alerted).length;
  const visibleResults = showUnmatched ? results : results.filter((result) => result.matched);

  return (
    <View style={styles.container}>
      <View style={styles.scanPanel}>
        <View style={styles.scanPanelHeader}>
          <View style={styles.scanIcon}>
            <Ionicons name="scan-outline" size={18} color={colors.theme.secondary} />
          </View>
          <Text style={styles.scanPanelTitle}>Scanned text</Text>
        </View>
        <Text style={styles.scannedText} numberOfLines={4}>
          {scannedText || 'No text was captured.'}
        </Text>
      </View>

      <View style={styles.resultsHeader}>
        <Text style={styles.resultsTitle}>Results</Text>
        {!loading && results.length > 0 && (
          <Text style={styles.resultsSummary}>
            {matchedCount} matched
            {unmatchedCount > 0 ? ` · ${unmatchedCount} not found` : ''}
            {alertedCount > 0 ? ` · ${alertedCount} with alerts` : ''}
            {responseTime !== null ? ` · ${Math.round(responseTime)} ms` : ''}
          </Text>
        )}
      </View>

      {loading ? (
        <View style={styles.centeredState}>
          <ActivityIndicator color={colors.theme.primary} />
          <Text style={styles.stateText}>Matching ingredients...</Text>
        </View>
      ) : visibleResults.length === 0 ? (
        <View style={styles.centeredState}>
          <View style={styles.emptyIcon}>
            <Ionicons name="scan-outline" size={28} color={colors.theme.primary} />
          </View>
          <Text style={styles.emptyTitle}>
            {visibleResults.length === 0
              ? 'No ingredients detected'
              : 'No matching ingredients found'}
          </Text>
          <Text style={styles.stateText}>
            {results.length === 0
              ? 'Try scanning the ingredient list again.'
              : 'No ingredients in the databse matched your search.'}
          </Text>
        </View>
      ) : (
        <ScrollView contentContainerStyle={styles.resultsList}>
          {visibleResults.map((result) => (
            <IngredientResult
              key={result.id}
              name={result.name}
              description={result.description}
              tags={result.tags}
              status={!result.matched ? 'unmatched' : result.alerted ? 'alerted' : 'matched'}
              onPress={
                result.matched
                  ? () =>
                      navigation.navigate('IngredientDetailed', {
                        ingredientId: result.id,
                      })
                  : undefined
              }
            />
          ))}
        </ScrollView>
      )}
    </View>
  );
}

const createStyles = (colors: import('../theme/colors').SemanticThemeColors) =>
  StyleSheet.create({
    container: {
      flex: 1,
      paddingHorizontal: spacing.md,
      backgroundColor: colors.surface,
    },
    scanPanel: {
      padding: spacing.md,
      marginTop: spacing.md,
      backgroundColor: colors.content,
      borderWidth: border.thin,
      borderColor: `${colors.primary}35`,
      borderRadius: radii.large,
    },
    scanPanelHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.sm,
      marginBottom: spacing.sm,
    },
    scanIcon: {
      width: 28,
      height: 28,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: colors.surface,
      borderRadius: radii.full,
    },
    scanPanelTitle: {
      color: colors.text,
      fontSize: typography.fontSizes.medium,
      fontFamily: typography.fonts.heading,
      fontWeight: typography.fontWeights.bold,
    },
    scannedText: {
      color: colors.primaryAccent,
      fontSize: typography.fontSizes.xsmall,
      fontFamily: typography.fonts.mono,
      lineHeight: typography.fontSizes.xsmall * typography.lineHeights.normal,
    },
    resultsHeader: {
      flexDirection: 'row',
      alignItems: 'baseline',
      justifyContent: 'space-between',
      gap: spacing.sm,
      marginTop: spacing.lg,
      marginBottom: spacing.sm,
    },
    resultsTitle: {
      color: colors.text,
      fontSize: typography.fontSizes.large,
      fontFamily: typography.fonts.heading,
      fontWeight: typography.fontWeights.bold,
    },
    resultsSummary: {
      flexShrink: 1,
      color: colors.primaryAccent,
      fontSize: typography.fontSizes.small,
      fontFamily: typography.fonts.body,
      textAlign: 'right',
    },
    resultsList: {
      paddingBottom: spacing.lg,
    },
    centeredState: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: spacing.lg,
      paddingBottom: spacing.xl,
    },
    emptyIcon: {
      width: 52,
      height: 52,
      alignItems: 'center',
      justifyContent: 'center',
      marginBottom: spacing.sm,
      backgroundColor: colors.content,
      borderRadius: radii.full,
    },
    emptyTitle: {
      marginBottom: spacing.xs,
      color: colors.text,
      fontSize: typography.fontSizes.large,
      fontFamily: typography.fonts.heading,
      fontWeight: typography.fontWeights.bold,
    },
    stateText: {
      marginTop: spacing.sm,
      color: colors.primaryAccent,
      fontSize: typography.fontSizes.small,
      fontFamily: typography.fonts.body,
      textAlign: 'center',
    },
  });
