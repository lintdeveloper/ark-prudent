import type { JSX, SVGProps } from 'react';
import { SquaresFourIcon } from '@phosphor-icons/react/dist/ssr/SquaresFour';
import { ArrowsLeftRightIcon } from '@phosphor-icons/react/dist/ssr/ArrowsLeftRight';
import { ClipboardTextIcon } from '@phosphor-icons/react/dist/ssr/ClipboardText';
import { BellIcon } from '@phosphor-icons/react/dist/ssr/Bell';
import { FlagIcon } from '@phosphor-icons/react/dist/ssr/Flag';
import { BuildingsIcon } from '@phosphor-icons/react/dist/ssr/Buildings';
import { ClockCounterClockwiseIcon } from '@phosphor-icons/react/dist/ssr/ClockCounterClockwise';
import { ChartPieSliceIcon } from '@phosphor-icons/react/dist/ssr/ChartPieSlice';
import { SidebarSimpleIcon } from '@phosphor-icons/react/dist/ssr/SidebarSimple';
import { ListIcon } from '@phosphor-icons/react/dist/ssr/List';
import { CaretDownIcon } from '@phosphor-icons/react/dist/ssr/CaretDown';
import { CaretRightIcon } from '@phosphor-icons/react/dist/ssr/CaretRight';
import { CaretUpDownIcon } from '@phosphor-icons/react/dist/ssr/CaretUpDown';
import { CopyIcon } from '@phosphor-icons/react/dist/ssr/Copy';
import { CheckIcon } from '@phosphor-icons/react/dist/ssr/Check';
import { SignOutIcon } from '@phosphor-icons/react/dist/ssr/SignOut';
import { PlusIcon } from '@phosphor-icons/react/dist/ssr/Plus';
import { ArrowLeftIcon } from '@phosphor-icons/react/dist/ssr/ArrowLeft';
import { ArrowUpRightIcon } from '@phosphor-icons/react/dist/ssr/ArrowUpRight';
import { InfoIcon } from '@phosphor-icons/react/dist/ssr/Info';
import { CheckCircleIcon } from '@phosphor-icons/react/dist/ssr/CheckCircle';
import { WarningIcon } from '@phosphor-icons/react/dist/ssr/Warning';
import { WarningCircleIcon } from '@phosphor-icons/react/dist/ssr/WarningCircle';
import { LightbulbIcon } from '@phosphor-icons/react/dist/ssr/Lightbulb';
import { ShieldCheckIcon } from '@phosphor-icons/react/dist/ssr/ShieldCheck';
import { UsersIcon } from '@phosphor-icons/react/dist/ssr/Users';
import { CoinsIcon } from '@phosphor-icons/react/dist/ssr/Coins';
import { FileMagnifyingGlassIcon } from '@phosphor-icons/react/dist/ssr/FileMagnifyingGlass';
import { SealCheckIcon } from '@phosphor-icons/react/dist/ssr/SealCheck';
import { HourglassIcon } from '@phosphor-icons/react/dist/ssr/Hourglass';
import { ArrowRightIcon } from '@phosphor-icons/react/dist/ssr/ArrowRight';

/**
 * The icons the portals use: Phosphor, imported one file at a time from its server-rendered build,
 * so an icon is plain SVG in the HTML with no client JavaScript and no context provider, and the
 * barrel of 1,500 icons is never loaded.
 *
 * Typed here rather than through Phosphor's own declarations: those import '../lib/types' with no
 * file extension, which this repo's `nodenext` resolution refuses, so under skipLibCheck every icon
 * silently became `any`. `Icon` is Phosphor's documented prop surface.
 *
 * House style: `duotone` in navigation, `fill` for the current page and for an icon inside a status
 * pill, `regular` everywhere else.
 */
export type IconWeight = 'thin' | 'light' | 'regular' | 'bold' | 'fill' | 'duotone';
export interface IconProps extends Omit<SVGProps<SVGSVGElement>, 'ref' | 'children'> {
  size?: number | string;
  weight?: IconWeight;
  color?: string;
  mirrored?: boolean;
  alt?: string;
}
export type Icon = (props: IconProps) => JSX.Element;

// Navigation.
export const IconDashboard = SquaresFourIcon as Icon;
export const IconTransactions = ArrowsLeftRightIcon as Icon;
export const IconReports = ClipboardTextIcon as Icon;
export const IconAlerts = BellIcon as Icon;
export const IconMilestones = FlagIcon as Icon;
export const IconOrganizations = BuildingsIcon as Icon;
export const IconActivity = ClockCounterClockwiseIcon as Icon;
export const IconPortfolio = ChartPieSliceIcon as Icon;

// Controls.
export const IconSidebar = SidebarSimpleIcon as Icon;
export const IconMenu = ListIcon as Icon;
export const IconCaretRight = CaretRightIcon as Icon;
export const IconCaretDown = CaretDownIcon as Icon;
export const IconCaretUpDown = CaretUpDownIcon as Icon;
export const IconCopy = CopyIcon as Icon;
export const IconCheck = CheckIcon as Icon;
export const IconSignOut = SignOutIcon as Icon;
export const IconPlus = PlusIcon as Icon;
export const IconArrowLeft = ArrowLeftIcon as Icon;
export const IconArrowUpRight = ArrowUpRightIcon as Icon;
export const IconArrowRight = ArrowRightIcon as Icon;

// States.
export const IconInfo = InfoIcon as Icon;
export const IconCheckCircle = CheckCircleIcon as Icon;
export const IconWarning = WarningIcon as Icon;
export const IconAlertCircle = WarningCircleIcon as Icon;
export const IconLightbulb = LightbulbIcon as Icon;
export const IconShield = ShieldCheckIcon as Icon;
export const IconUsers = UsersIcon as Icon;

// Things on the record: money received, a report under review, a published report, time running out.
export const IconCoins = CoinsIcon as Icon;
export const IconReview = FileMagnifyingGlassIcon as Icon;
export const IconPublished = SealCheckIcon as Icon;
export const IconHourglass = HourglassIcon as Icon;
