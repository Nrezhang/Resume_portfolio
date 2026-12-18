export const minutes = clock => Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3));
export const clockAt = value => [Math.floor(value / 60) % 24, value % 60].map(n => String(n).padStart(2, '0')).join(':');
export function clockLabel(clock) {
  const [hour, minute] = clock.split(':');
  return (Number(hour) % 12 || 12) + (minute === '00' ? '' : ':' + minute) + (Number(hour) < 12 ? ' AM' : ' PM');
}
export function durationLabel(value) {
  const hours = Math.floor(value / 60), rest = value % 60;
  return [hours && hours + 'h', rest && rest + 'm'].filter(Boolean).join(' ');
}
export function eventTiming(item) {
  if (!item.time) return 'Time open';
  if (!item.endTime) return clockLabel(item.time) + ' · End open';
  const duration = (minutes(item.endTime) || 1440) - minutes(item.time);
  return clockLabel(item.time) + ' – ' + clockLabel(item.endTime) + ' · ' + durationLabel(duration);
}

// Partition overlapping intervals into lanes; a start-only event gets a compact marker.
export function calendarLayout(entries) {
  const blocks = entries.filter(({ item }) => item.time).map(entry => {
    const start = minutes(entry.item.time);
    const end = entry.item.endTime ? minutes(entry.item.endTime) || 1440 : start;
    return { ...entry, start, end, displayEnd: entry.item.endTime ? end : Math.min(start + 30, 1440) };
  }).sort((a, b) => a.start - b.start || b.end - a.end);
  let cluster = [], lanes = [];
  const finish = () => { for (const block of cluster) block.lanes = lanes.length; };
  for (const block of blocks) {
    if (lanes.every(end => end <= block.start)) {
      finish();
      cluster = []; lanes = [];
    }
    const free = lanes.findIndex(end => end <= block.start);
    block.lane = free < 0 ? lanes.length : free;
    lanes[block.lane] = block.displayEnd;
    cluster.push(block);
  }
  finish();
  return blocks;
}
