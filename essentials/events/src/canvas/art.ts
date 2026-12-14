import alpine from './covers/alpine.webp'
import bloom from './covers/bloom.webp'
import midnight from './covers/midnight.webp'
import citrus from './covers/citrus.webp'

export const covers = { alpine, bloom, midnight, citrus }

function mask(path: string) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="${path}" fill="none" stroke="black" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`
  return 'data:image/svg+xml,' + encodeURIComponent(svg)
}

export const icons = {
  calendar: mask('M6 5H18Q21 5 21 8V18Q21 21 18 21H6Q3 21 3 18V8Q3 5 6 5ZM8 3V7M16 3V7M3 10H21M8 14H9M12 14H13M16 14H17M8 17H9M12 17H13'),
  pin: mask('M12 22Q4 14 4 10A8 8 0 0 1 20 10Q20 14 12 22ZM15 10A3 3 0 1 1 9 10A3 3 0 1 1 15 10Z'),
  search: mask('M17 10A7 7 0 1 1 3 10A7 7 0 0 1 17 10ZM15 15L21 21'),
  plus: mask('M4 12H20M12 4V20'),
  check: mask('M4 12L10 18L20 6'),
  ticket: mask('M2 5H22V9A3 3 0 0 0 22 15V19H2V15A3 3 0 0 0 2 9ZM14 5V8M14 11V13M14 16V19'),
}
export const iconVars = Object.entries(icons).map(([key, url]) => `--icon-${key}:url("${url}")`).join(';')
