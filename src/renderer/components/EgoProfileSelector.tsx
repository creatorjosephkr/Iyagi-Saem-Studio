import React, { useEffect } from 'react';
import { RefreshCw, UserCircle2 } from 'lucide-react';
import { useAppStore } from '../store/useAppStore';

interface EgoProfileSelectorProps {
  /** Controlled value; if omitted, syncs directly with settings.egoBrowserProfileId */
  value?: string;
  /** Controlled change handler; if omitted, calls updateSettings({ egoBrowserProfileId }) */
  onChange?: (profileId: string) => void;
  /** Layout variant */
  layout?: 'row' | 'stacked' | 'inline';
  label?: string;
  disabled?: boolean;
  compact?: boolean;
  className?: string;
}

export const EgoProfileSelector: React.FC<EgoProfileSelectorProps> = ({
  value,
  onChange,
  layout = 'row',
  label = 'Ego 프로필',
  disabled = false,
  compact = false,
  className = '',
}) => {
  const {
    settings,
    diagnostics,
    egoProfiles,
    egoProfilesLoading,
    egoProfilesLoaded,
    refreshEgoProfiles,
    updateSettings,
  } = useAppStore();

  const effectiveValue = value !== undefined ? value : (settings?.egoBrowserProfileId ?? '');

  useEffect(() => {
    if (!egoProfilesLoaded && !egoProfilesLoading && diagnostics?.egoBrowser.found) {
      void refreshEgoProfiles();
    }
  }, [egoProfilesLoaded, egoProfilesLoading, diagnostics?.egoBrowser.found, refreshEgoProfiles]);

  const handleChange = (next: string) => {
    if (onChange) {
      onChange(next);
    } else {
      void updateSettings({ egoBrowserProfileId: next });
    }
  };

  const hasSelectedInList =
    !effectiveValue || egoProfiles.some((p) => p.id === effectiveValue);

  const selectControl = (
    <div className="flex items-center gap-1.5 min-w-0">
      <select
        value={effectiveValue}
        disabled={disabled}
        onChange={(e) => handleChange(e.target.value)}
        title="웹 AI(ChatGPT · Gemini · Google Flow · Muse AI) 실행에 사용할 Ego 브라우저 프로필"
        className={
          layout === 'stacked'
            ? compact
              ? 'flex-1 min-w-0 px-2.5 py-2 rounded-lg bg-zinc-950 border border-zinc-700 text-xs text-white disabled:opacity-50'
              : 'flex-1 min-w-0 px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-700 text-sm text-white disabled:opacity-50'
            : layout === 'inline'
              ? 'px-2 py-1.5 rounded-lg bg-zinc-950 border border-zinc-700 text-xs text-white max-w-[190px] disabled:opacity-50'
              : 'px-2.5 py-1 rounded-lg bg-zinc-950 border border-zinc-700 text-xs text-white max-w-[200px] disabled:opacity-50'
        }
      >
        <option value="">기본 프로필 (자동)</option>
        {!hasSelectedInList && (
          <option value={effectiveValue}>{effectiveValue}</option>
        )}
        {egoProfiles.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name && p.name !== p.id ? `${p.name} (${p.id})` : p.id}
            {p.isDefault ? ' · 기본' : ''}
          </option>
        ))}
      </select>
      <button
        type="button"
        disabled={disabled || egoProfilesLoading}
        onClick={() => void refreshEgoProfiles()}
        title="Ego 브라우저 프로필 목록 새로고침"
        className={
          layout === 'stacked'
            ? compact
              ? 'p-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 border border-zinc-700 text-zinc-300 cursor-pointer disabled:opacity-50 shrink-0'
              : 'p-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 border border-zinc-700 text-zinc-300 cursor-pointer disabled:opacity-50 shrink-0'
            : 'p-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 border border-zinc-700 text-zinc-300 cursor-pointer disabled:opacity-50 shrink-0'
        }
      >
        <RefreshCw className={`w-3.5 h-3.5 ${egoProfilesLoading ? 'animate-spin' : ''}`} />
      </button>
    </div>
  );

  if (layout === 'stacked') {
    return (
      <div className={className}>
        <label
          className={`flex items-center gap-1 text-zinc-300 mb-1 font-medium ${
            compact ? 'text-[11px]' : 'text-xs gap-1.5'
          }`}
        >
          <UserCircle2 className={`${compact ? 'w-3 h-3' : 'w-3.5 h-3.5'} text-sky-400 shrink-0`} />
          <span className="truncate">{label}</span>
        </label>
        {selectControl}
      </div>
    );
  }

  if (layout === 'inline') {
    return (
      <div className={`flex items-center gap-1.5 ${className}`}>
        <span className="text-xs text-zinc-400 flex items-center gap-1 whitespace-nowrap">
          <UserCircle2 className="w-3.5 h-3.5 text-sky-400 shrink-0" />
          {label}
        </span>
        {selectControl}
      </div>
    );
  }

  return (
    <div className={`flex items-center justify-between gap-2 ${className}`}>
      <span className="text-xs font-semibold text-zinc-300 flex items-center gap-1 whitespace-nowrap">
        <UserCircle2 className="w-3.5 h-3.5 text-sky-400 shrink-0" />
        {label}
      </span>
      {selectControl}
    </div>
  );
};
