import { textStyles } from '@/styles/textStyles';
import { style } from '@vanilla-extract/css';

export const container = style({
    display: 'flex',
    alignItems: 'center',
    gap: 8,
});

export const emoji = style({
    ...textStyles.headline1,
    fontFamily: '"Apple Color Emoji", "Noto Color Emoji", sans-serif',
    flexShrink: 0,
});

export const title = style({
    ...textStyles.headline1,
});
