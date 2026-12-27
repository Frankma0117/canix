import {
  Activity, AlarmClock, Apple, Ban, Bell, Bike, BookOpen, Bot, Briefcase, Building2, Cake, CalendarDays, Car, ChefHat, CheckCircle2, ClipboardList,
  Clapperboard, Coffee, Compass, CreditCard, Dumbbell, Droplet, FlaskConical, Film, Footprints, Gamepad2, Goal, Hand, Heart, Image as ImageIcon, Inbox,
  Languages, Laptop, Lightbulb, Link2, Lock, Mail, Megaphone, MessageCircle, Mic, Monitor, Moon, Music, Package, Palette, PawPrint, PenLine, Pencil,
  Phone, PersonStanding, Pill, Plane, Repeat, Scissors, ShoppingCart, Shirt, ShowerHead, Smartphone, Soup, Sparkles, Sprout, Square, Star, Stethoscope,
  Swords, Trophy, Tv, TriangleAlert, User, Users, Utensils, Volume2, VolumeX, Waves, Wrench, XCircle, Zap, Sparkle, Brush, Hash, Hexagon,
  type LucideIcon,
} from 'lucide-react';

/**
 * System emojis -> lucide icons. The interface never shows the system's default emojis as icons;
 * an emoji the user typed themselves (not in this map) is still shown as the text they chose.
 */
const MAP: Record<string, LucideIcon> = {
  '🔔': Bell, '💧': Droplet, '🩱': Shirt, '💊': Pill, '🍊': Apple, '🥤': Droplet, '🧴': FlaskConical, '✨': Sparkles, '🚿': ShowerHead,
  '🪥': Sparkle, '💇': Scissors, '💅': Sparkles, '🎽': Shirt, '😴': Moon, '⏰': AlarmClock, '🩺': Stethoscope,
  '🧘': PersonStanding, '🥊': Swords, '💃': Music, '🏃': Footprints, '🚴': Bike, '🏊': Waves, '⚽': Goal, '🏋️': Dumbbell, '💪': Dumbbell,
  '🍳': ChefHat, '🍽️': Utensils, '🍲': Soup, '🛒': ShoppingCart, '☕': Coffee, '🍎': Apple,
  '📚': BookOpen, '🗣️': Languages, '💻': Laptop, '📖': BookOpen, '✍️': PenLine, '👥': Users, '💼': Briefcase, '📧': Mail, '📞': Phone,
  '🎵': Music, '🙏': Heart, '👕': Shirt, '🧹': Brush, '🐾': PawPrint, '🌱': Sprout, '💳': CreditCard, '🚗': Car, '🎂': Cake, '✈️': Plane,
  '📅': CalendarDays, '🗓️': CalendarDays, '🔹': Hash, '🎬': Film, '📺': Tv, '🎮': Gamepad2, '🎙️': Mic, '📋': ClipboardList, '🔁': Repeat,
  '✅': CheckCircle2, '❌': XCircle, '🔗': Link2, '💡': Lightbulb, '📝': PenLine, '📣': Megaphone, '🧭': Compass, '⭐': Star, '📱': Smartphone,
  '🖥️': Monitor, '⬛': Square, '💬': MessageCircle, '🤖': Bot, '🖼️': ImageIcon, '🎞️': Clapperboard, '🎨': Palette, '⚡': Zap, '✋': Hand,
  '🔊': Volume2, '🔇': VolumeX, '⚠️': TriangleAlert, '⚠': TriangleAlert, '⛔': Ban, '✏️': Pencil, '🏆': Trophy, '📦': Package, '👤': User,
  '🔒': Lock, '📭': Inbox, '🏥': Building2, '🚫': Ban, '🔷': Hexagon, '📸': ImageIcon, '🛠️': Wrench, '📊': Activity, '👔': Briefcase,
};

const strip = (e: string) => e.replace(/\uFE0F/g, '');
const NORM: Record<string, LucideIcon> = Object.fromEntries(Object.entries(MAP).map(([k, v]) => [strip(k), v]));

export const hasIcon = (emoji: string | null | undefined) => !!emoji && strip(emoji) in NORM;

/** Draws `emoji` as a lucide icon when it's one of the system's own; otherwise (a user's pick) as text. */
export function EmojiIcon({
  emoji,
  size = 16,
  className = '',
  fallback = 'text',
}: {
  emoji: string | null | undefined;
  size?: number;
  className?: string;
  /** What to draw for an emoji outside the map: the text itself (user's choice) or nothing. */
  fallback?: 'text' | 'none';
}) {
  if (!emoji) return null;
  const Icon = NORM[strip(emoji)];
  if (Icon) return <Icon size={size} strokeWidth={2.1} aria-hidden className={`inline-block shrink-0 align-[-0.15em] ${className}`} />;
  if (fallback === 'none') return null;
  return <span aria-hidden className={className} style={{ fontSize: size }}>{emoji}</span>;
}
