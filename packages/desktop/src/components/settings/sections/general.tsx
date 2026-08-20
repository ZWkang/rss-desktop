import type { DesktopRuntimeSettings } from '@agent-collab/contracts';
import { AlertCircleIcon } from 'lucide-react';
import type { ReactElement } from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';

import { getRuntimeSettings, setRuntimeSettings } from '@/actions/runtime-settings';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';

import SettingsSwitch from '../primitives/settings-switch';
import SettingsCard from '../settings-card';
import SettingsRow from '../settings-row';

const PREFERENCE_SUCCESS_TOAST_ID = 'desktop-preference-success';

type Operation = { kind: 'reading' } | { kind: 'saving'; target: boolean } | null;
type RuntimeSettingsFailure =
  { kind: 'reading'; message: string } | { kind: 'saving'; message: string; target: boolean };

export default function GeneralSettingsSection(): ReactElement {
  const [settings, setSettings] = useState<DesktopRuntimeSettings | null>(null);
  const [operation, setOperation] = useState<Operation>({ kind: 'reading' });
  const [failure, setFailure] = useState<RuntimeSettingsFailure | null>(null);
  const requestIdRef = useRef(0);

  const readSettings = useCallback(async (): Promise<void> => {
    const requestId = ++requestIdRef.current;
    setOperation({ kind: 'reading' });
    setFailure(null);
    try {
      const confirmed = await getRuntimeSettings();
      if (requestIdRef.current !== requestId) return;
      setSettings(confirmed);
    } catch (error) {
      if (requestIdRef.current !== requestId) return;
      const message = formatError(error);
      setFailure({ kind: 'reading', message });
      toast.error('运行时设置读取失败', { description: message });
    } finally {
      if (requestIdRef.current === requestId) setOperation(null);
    }
  }, []);

  useEffect(() => {
    void readSettings();
    return () => {
      requestIdRef.current += 1;
    };
  }, [readSettings]);

  const changePreventSystemSleep = async (target: boolean): Promise<void> => {
    if (operation !== null) return;
    const requestId = ++requestIdRef.current;
    setOperation({ kind: 'saving', target });
    setFailure(null);
    try {
      const confirmed = await setRuntimeSettings({ preventSystemSleep: target });
      if (requestIdRef.current !== requestId) return;
      setSettings(confirmed);
      toast.success(confirmed.preventSystemSleep ? '已开启运行时防止系统休眠' : '已关闭运行时防止系统休眠', {
        id: PREFERENCE_SUCCESS_TOAST_ID,
      });
    } catch (error) {
      if (requestIdRef.current !== requestId) return;
      const message = formatError(error);
      setFailure({ kind: 'saving', message, target });
      toast.error('运行时防休眠设置保存失败', { description: message });
    } finally {
      if (requestIdRef.current === requestId) setOperation(null);
    }
  };

  const checked = settings?.preventSystemSleep ?? false;

  return (
    <div className="flex flex-col gap-6">
      <SettingsCard title="运行时" hint="仅在桌面应用运行期间生效">
        <SettingsRow
          label="运行时防止系统休眠"
          description="开启后，应用运行期间会阻止系统因空闲自动休眠；显示器仍可按系统设置关闭，手动睡眠与关机不受影响。"
          control={
            <SettingsSwitch
              ariaLabel="运行时防止系统休眠"
              checked={checked}
              disabled={settings === null}
              loading={operation !== null}
              onChange={(next) => {
                void changePreventSystemSleep(next);
              }}
            />
          }
        />

        {failure === null ? null : (
          <Alert className="mt-2" variant="destructive">
            <AlertCircleIcon aria-hidden="true" />
            <AlertTitle>{failure.kind === 'reading' ? '运行时设置读取失败' : '运行时防休眠设置保存失败'}</AlertTitle>
            <AlertDescription className="break-words">
              <p>{failure.message}</p>
              <p className="mt-1">
                {failure.kind === 'reading'
                  ? '未读取到已确认状态，开关保持禁用。请修复设置文件或权限问题后重试。'
                  : '开关仍显示上一次确认值；实际运行时状态以错误详情为准，可重试相同目标。'}
              </p>
              <Button
                className="mt-2"
                onClick={() => {
                  if (failure.kind === 'reading') void readSettings();
                  else void changePreventSystemSleep(failure.target);
                }}
                size="sm"
                type="button"
                variant="outline"
              >
                {failure.kind === 'reading'
                  ? '重试读取运行时设置'
                  : `重试${failure.target ? '开启' : '关闭'}运行时防止系统休眠`}
              </Button>
            </AlertDescription>
          </Alert>
        )}
      </SettingsCard>
    </div>
  );
}

function formatError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
