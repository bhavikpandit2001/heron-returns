import { Badge, Text } from '@mantine/core';

export function StockLevel({ stock }: { stock: number }) {
  if (stock === 0)
    return (
      <Badge color="red" variant="light">
        0 · Out of stock
      </Badge>
    );
  return (
    <Text span fw={600} c={stock <= 5 ? 'orange.8' : undefined}>
      {stock}
    </Text>
  );
}
