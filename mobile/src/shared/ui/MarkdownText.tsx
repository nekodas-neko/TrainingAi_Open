import { memo } from 'react';
import { Linking, View } from 'react-native';
import { AppText } from './AppText';
import { Stack } from './Stack';
import { useTheme } from '../theme/ThemeProvider';
import { firstBlockLabel, parseMarkdownCached, type Block, type Inline } from './markdown-model';

type BodyVariant = 'body' | 'bodyRelaxed';
type Marks = { bold?: boolean; italic?: boolean };

function Inlines({
  nodes,
  bodyVariant,
  marks = {},
}: {
  nodes: Inline[];
  bodyVariant: BodyVariant;
  marks?: Marks;
}) {
  const { theme } = useTheme();
  return (
    <>
      {nodes.map((node, i) => {
        if (node.type === 'text')
          return marks.bold || marks.italic ? (
            <AppText
              key={i}
              variant={marks.bold ? 'label' : bodyVariant}
              style={marks.italic ? { fontStyle: 'italic' } : undefined}
            >
              {node.text}
            </AppText>
          ) : (
            node.text
          );
        if (node.type === 'code')
          return (
            <AppText
              key={i}
              mono
              variant={bodyVariant}
              style={{ backgroundColor: theme.colors.raised }}
            >
              {node.text}
            </AppText>
          );
        if (node.type === 'link')
          return (
            <AppText
              key={i}
              variant={marks.bold ? 'label' : bodyVariant}
              tone="brand"
              accessibilityRole="link"
              style={{ textDecorationLine: 'underline' }}
              onPress={() => void Linking.openURL(node.href).catch(() => {})}
            >
              <Inlines nodes={node.children} bodyVariant={bodyVariant} marks={marks} />
            </AppText>
          );
        return (
          <Inlines
            key={i}
            nodes={node.children}
            bodyVariant={bodyVariant}
            marks={{ ...marks, [node.type]: true }}
          />
        );
      })}
    </>
  );
}

function BlockView({
  block,
  bodyVariant,
  selectable,
  label,
}: {
  block: Block;
  bodyVariant: BodyVariant;
  selectable?: boolean;
  /** Read aloud in place of the block's own text (the first block, with who is speaking). */
  label?: string;
}) {
  const { theme } = useTheme();
  if (block.type === 'table')
    return (
      <View style={{ borderWidth: 1, borderColor: theme.colors.border, borderRadius: theme.radii.control }}>
        {[block.header, ...block.rows].map((row, r) => (
          <View
            key={r}
            style={{
              flexDirection: 'row',
              borderTopWidth: r ? 1 : 0,
              borderColor: theme.colors.border,
            }}
          >
            {row.map((cell, c) => (
              <View key={c} style={{ flex: 1, minWidth: 0, padding: theme.spacing.xs }}>
                <AppText
                  variant={bodyVariant}
                  selectable={selectable}
                  accessibilityLabel={r === 0 && c === 0 ? label : undefined}
                >
                  <Inlines nodes={cell} bodyVariant={bodyVariant} marks={r === 0 ? { bold: true } : {}} />
                </AppText>
              </View>
            ))}
          </View>
        ))}
      </View>
    );
  if (block.type === 'bullet' || block.type === 'number')
    return (
      <View style={{ flexDirection: 'row', gap: theme.spacing.xs }}>
        <AppText variant={bodyVariant}>{block.type === 'bullet' ? '•' : block.marker}</AppText>
        <AppText
          variant={bodyVariant}
          selectable={selectable}
          accessibilityLabel={label}
          style={{ flex: 1, minWidth: 0 }}
        >
          <Inlines nodes={block.children} bodyVariant={bodyVariant} />
        </AppText>
      </View>
    );
  return (
    <AppText
      variant={block.type === 'heading' ? 'label' : bodyVariant}
      selectable={selectable}
      accessibilityLabel={label}
    >
      <Inlines nodes={block.children} bodyVariant={bodyVariant} />
    </AppText>
  );
}

export const MarkdownText = memo(function MarkdownText({
  children,
  bodyVariant = 'body',
  selectable,
  speaker,
}: {
  children: string;
  bodyVariant?: BodyVariant;
  /** Lets the person select and copy the text; off unless asked, so other callers are unchanged. */
  selectable?: boolean;
  /** Who is speaking, said before the first block only; each block stays its own element. */
  speaker?: string;
}) {
  return (
    <Stack>
      {parseMarkdownCached(children).map((block, i) => (
        <BlockView
          key={i}
          block={block}
          bodyVariant={bodyVariant}
          selectable={selectable}
          label={i === 0 && speaker ? firstBlockLabel(speaker, block) : undefined}
        />
      ))}
    </Stack>
  );
});
