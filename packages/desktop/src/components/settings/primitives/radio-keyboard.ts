export function getRadioTargetIndex(key: string, currentIndex: number, optionCount: number): number | null {
  switch (key) {
    case 'ArrowRight':
    case 'ArrowDown':
      return (currentIndex + 1) % optionCount;
    case 'ArrowLeft':
    case 'ArrowUp':
      return (currentIndex - 1 + optionCount) % optionCount;
    case 'Home':
      return 0;
    case 'End':
      return optionCount - 1;
    default:
      return null;
  }
}
