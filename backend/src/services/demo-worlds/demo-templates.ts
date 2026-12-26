/**
 * Pure data for demo worlds, in Colombian Spanish. One template per world kind. The generator
 * (demo-worlds.service.ts) turns these into rows; nothing here touches the database.
 */

export type WorldKind = 'personal' | 'sales' | 'services' | 'delivery' | 'fashion';
export const WORLD_KINDS: WorldKind[] = ['personal', 'sales', 'services', 'delivery', 'fashion'];

export interface DemoCity {
  name: string;
  lat: number;
  lng: number;
  barrios: string[];
}

export const CITIES: Record<string, DemoCity> = {
  Medellín: { name: 'Medellín', lat: 6.2442, lng: -75.5812, barrios: ['El Poblado', 'Laureles', 'Belén', 'Envigado', 'Robledo', 'Conquistadores', 'Estadio', 'Manrique'] },
  Bogotá: { name: 'Bogotá', lat: 4.711, lng: -74.0721, barrios: ['Chapinero', 'Usaquén', 'Teusaquillo', 'Suba', 'Kennedy', 'Cedritos', 'La Candelaria', 'Fontibón'] },
  Cali: { name: 'Cali', lat: 3.4516, lng: -76.532, barrios: ['San Fernando', 'Granada', 'Ciudad Jardín', 'Tequendama', 'Versalles', 'El Peñón', 'Meléndez', 'Alameda'] },
  Barranquilla: { name: 'Barranquilla', lat: 10.9685, lng: -74.7813, barrios: ['El Prado', 'Alto Prado', 'Riomar', 'Boston', 'Ciudad Jardín', 'Villa Country', 'Miramar', 'Los Nogales'] },
  Bucaramanga: { name: 'Bucaramanga', lat: 7.1193, lng: -73.1227, barrios: ['Cabecera', 'Sotomayor', 'García Rovira', 'Mejoras Públicas', 'San Francisco', 'Cañaveral', 'Provenza', 'Real de Minas'] },
};
export const DEFAULT_CITY = 'Medellín';

export const FIRST_NAMES = ['Camila', 'Santiago', 'Valentina', 'Mateo', 'Isabella', 'Sebastián', 'Daniela', 'Andrés', 'Laura', 'Juan David', 'Paola', 'Felipe', 'Natalia', 'Carlos', 'Mariana', 'Esteban', 'Juliana', 'Nicolás', 'Sara', 'Alejandro', 'Luisa', 'Cristian', 'Manuela', 'Daniel', 'Catalina', 'Julián'];
export const LAST_NAMES = ['Gómez', 'Rodríguez', 'Martínez', 'López', 'Hernández', 'García', 'Ramírez', 'Torres', 'Vargas', 'Castaño', 'Restrepo', 'Londoño', 'Ospina', 'Cárdenas', 'Moreno', 'Jiménez', 'Salazar', 'Arango'];
export const STREET_KINDS = ['Calle', 'Carrera', 'Transversal', 'Diagonal', 'Avenida'];

export interface SalesProduct {
  key: string;
  name: string;
  price: number;
  description: string;
  flavor?: Partial<Record<'sweet' | 'sour' | 'salty' | 'spicy' | 'bitter' | 'umami', number>>;
  notes?: string;
  ingredients?: string;
  allergens?: string;
  /** Photo file in backend/assets/store-demo (without extension). */
  photo: string;
  featured?: boolean;
  cold?: boolean;
}
export interface SalesCategory {
  name: string;
  products: SalesProduct[];
}

export const SALES_CATEGORIES: SalesCategory[] = [
  {
    name: 'Hamburguesas',
    products: [
      { key: 'clasica', name: 'Hamburguesa Clásica', price: 18000, description: 'Carne de res 150 g, queso, lechuga, tomate y salsa de la casa.', flavor: { salty: 3, umami: 4 }, notes: 'jugosa, tradicional', ingredients: 'Pan brioche, carne de res, queso cheddar, lechuga, tomate, salsa de la casa', allergens: 'Gluten, lácteos, huevo', photo: 'clasica', featured: true },
      { key: 'doble', name: 'Hamburguesa Doble Carne', price: 24000, description: 'Doble carne, doble queso y cebolla caramelizada.', flavor: { salty: 4, umami: 5 }, notes: 'contundente', ingredients: 'Pan brioche, 2 carnes de res, queso doble, cebolla caramelizada', allergens: 'Gluten, lácteos', photo: 'doble', featured: true },
      { key: 'bbq', name: 'Hamburguesa BBQ Tocineta', price: 24000, description: 'Salsa BBQ ahumada, tocineta crocante y aros de cebolla.', flavor: { sweet: 2, salty: 4, umami: 4 }, notes: 'ahumada', ingredients: 'Pan, carne, tocineta, salsa BBQ, aros de cebolla', allergens: 'Gluten, lácteos', photo: 'bbq' },
      { key: 'veggie', name: 'Hamburguesa Veggie', price: 20000, description: 'Medallón de lentejas y champiñones con aguacate.', flavor: { salty: 2, umami: 3 }, notes: 'vegetariana', ingredients: 'Pan integral, lentejas, champiñones, aguacate, lechuga', allergens: 'Gluten, soya', photo: 'veggie' },
    ],
  },
  {
    name: 'Perros y snacks',
    products: [
      { key: 'perro', name: 'Perro Caliente Especial', price: 14000, description: 'Salchicha, queso fundido, papas ripio y salsas.', flavor: { salty: 4, sweet: 1 }, notes: 'clásico callejero', ingredients: 'Pan, salchicha, queso, papa ripio, salsas', allergens: 'Gluten, lácteos', photo: 'perro' },
      { key: 'salchipapa', name: 'Salchipapa de la Casa', price: 16000, description: 'Papas a la francesa con salchicha, queso y salsas.', flavor: { salty: 4 }, notes: 'para compartir', ingredients: 'Papa, salchicha, queso, salsa rosada', allergens: 'Lácteos, huevo', photo: 'salchipapa', featured: true },
      { key: 'nuggets', name: 'Nuggets de Pollo x8', price: 12000, description: 'Ocho nuggets crocantes con salsa a elegir.', flavor: { salty: 3 }, notes: 'crocantes', ingredients: 'Pechuga de pollo, apanado', allergens: 'Gluten, huevo', photo: 'nuggets' },
      { key: 'papas', name: 'Papas Criollas', price: 8000, description: 'Porción de papas criollas fritas con sal marina.', flavor: { salty: 3 }, notes: 'doradas', ingredients: 'Papa criolla, aceite, sal', allergens: 'Ninguno', photo: 'papas' },
      { key: 'aros', name: 'Aros de Cebolla', price: 9000, description: 'Aros apanados con salsa ranch.', flavor: { salty: 3, sweet: 1 }, notes: 'crujientes', ingredients: 'Cebolla, harina, apanado', allergens: 'Gluten, lácteos', photo: 'aros' },
    ],
  },
  {
    name: 'Bebidas y postres',
    products: [
      { key: 'limonada', name: 'Limonada de Coco', price: 9000, description: 'Limonada cremosa con leche de coco.', flavor: { sweet: 3, sour: 3 }, notes: 'cítrica, cremosa', ingredients: 'Limón, leche de coco, azúcar, hielo', allergens: 'Ninguno', photo: 'limonada', cold: true },
      { key: 'gaseosa', name: 'Gaseosa 400 ml', price: 5000, description: 'Gaseosa personal bien fría.', flavor: { sweet: 5 }, notes: 'fría', ingredients: 'Bebida carbonatada', allergens: 'Ninguno', photo: 'gaseosa', cold: true },
      { key: 'malteada', name: 'Malteada de Chocolate', price: 11000, description: 'Helado de vainilla con chocolate y crema.', flavor: { sweet: 5 }, notes: 'espesa, cremosa', ingredients: 'Helado, leche, chocolate, crema', allergens: 'Lácteos', photo: 'malteada', cold: true },
      { key: 'helado', name: 'Copa de Helado', price: 10000, description: 'Tres bolas de helado con salsa y galleta.', flavor: { sweet: 5 }, notes: 'fría', ingredients: 'Helado, salsa, galleta', allergens: 'Lácteos, gluten', photo: 'helado', cold: true },
      { key: 'combo', name: 'Combo Brasa', price: 29000, description: 'Hamburguesa clásica, papas y gaseosa.', flavor: { salty: 4 }, notes: 'combo completo', ingredients: 'Hamburguesa clásica, papas, gaseosa', allergens: 'Gluten, lácteos', photo: 'combo', featured: true },
    ],
  },
];

export const BANKS = [
  { key: 'nequi', label: 'Nequi', color: '#C8007A' },
  { key: 'bancolombia', label: 'Bancolombia', color: '#FDDA24' },
  { key: 'davivienda', label: 'Davivienda', color: '#E1161E' },
  { key: 'daviplata', label: 'Daviplata', color: '#ED1C24' },
];

export interface ServiceItem {
  name: string;
  price: number;
  minutes: number;
  description: string;
}
export interface StaffItem {
  name: string;
  specialty: string;
  /** Indexes into the services list this person offers. */
  services: number[];
  /** Weekdays (0 = Sunday) and hours. */
  days: number[];
  from: string;
  to: string;
}

export const SERVICES_TEMPLATE = {
  businessType: 'Barbería y cuidado personal con citas',
  description: 'Cortes, barba y tratamientos con cita previa. Atendemos de lunes a sábado.',
  assistantName: 'Tijeras',
  hoursText: 'Lunes a sábado de 9:00 a. m. a 7:00 p. m.',
  services: [
    { name: 'Corte clásico', price: 28000, minutes: 40, description: 'Corte con tijera o máquina y acabado con navaja.' },
    { name: 'Corte y barba', price: 42000, minutes: 60, description: 'Corte completo más perfilado y arreglo de barba.' },
    { name: 'Arreglo de barba', price: 18000, minutes: 30, description: 'Perfilado, toalla caliente y aceite.' },
    { name: 'Coloración', price: 85000, minutes: 90, description: 'Tinte o decoloración con productos profesionales.' },
    { name: 'Tratamiento capilar', price: 55000, minutes: 45, description: 'Hidratación profunda y masaje capilar.' },
    { name: 'Corte infantil', price: 22000, minutes: 30, description: 'Corte para niños hasta 12 años.' },
  ] as ServiceItem[],
  staff: [
    { name: 'Andrés Londoño', specialty: 'Barbero senior', services: [0, 1, 2, 5], days: [1, 2, 3, 4, 5, 6], from: '09:00', to: '18:00' },
    { name: 'Camila Restrepo', specialty: 'Colorista', services: [3, 4, 0], days: [2, 3, 4, 5, 6], from: '10:00', to: '19:00' },
    { name: 'Julián Ospina', specialty: 'Barbero', services: [0, 1, 2, 5], days: [1, 2, 3, 4, 5], from: '11:00', to: '19:00' },
  ] as StaffItem[],
  notes: ['Prefiere corte bajo en los lados', 'Alergia a un tinte, usar prueba previa', 'Llega 10 minutos antes', 'Cliente frecuente', 'Pide siempre toalla caliente'],
};

export const DELIVERY_TEMPLATE = {
  businessType: 'Empresa de domicilios',
  description: 'Recogemos en los negocios aliados y entregamos en menos de 45 minutos.',
  assistantName: 'Rutas',
  partners: [
    { name: 'Pizzería La Masa', prep: 20, commission: 8 },
    { name: 'Sushi Kaori', prep: 25, commission: 10 },
    { name: 'Farmacia Salud Total', prep: 8, commission: 5 },
    { name: 'Panadería El Trigal', prep: 10, commission: 6 },
    { name: 'Asados Don Pepe', prep: 22, commission: 9 },
    { name: 'Heladería Polar', prep: 8, commission: 7 },
  ],
  couriers: [
    { name: 'Wilson Cardona', vehicle: 'Moto' },
    { name: 'Yeison Arboleda', vehicle: 'Moto' },
    { name: 'Daniela Pérez', vehicle: 'Bicicleta eléctrica' },
    { name: 'Brayan Úsuga', vehicle: 'Moto' },
    { name: 'Luis Mosquera', vehicle: 'Moto' },
  ],
};

export const PERSONAL_TEMPLATE = {
  reminders: ['Llamar a mamá', 'Pagar el recibo de la luz', 'Cita con el odontólogo', 'Renovar el seguro del carro', 'Comprar regalo de cumpleaños', 'Enviar la cotización al cliente'],
  routines: [
    { title: 'Ejercicio de la mañana', time: '06:00', weekdays: '1,3,5', kind: 'gym', minutes: 60 },
    { title: 'Leer 20 minutos', time: '21:00', weekdays: '1,2,3,4,5,6,0', kind: null, minutes: 20 },
    { title: 'Estiramientos', time: '07:30', weekdays: '2,4', kind: 'yoga', minutes: 20 },
  ],
  tasks: ['Revisar el correo', 'Mercar para la semana', 'Organizar el escritorio', 'Pedir cita médica', 'Lavar el carro', 'Preparar la presentación'],
  medications: [
    { name: 'Vitamina D', kind: 'vitamin', dose: '1 cápsula', times: ['08:00'], instructions: 'Con el desayuno' },
    { name: 'Omega 3', kind: 'supplement', dose: '2 cápsulas', times: ['13:00'], instructions: 'Después del almuerzo' },
    { name: 'Loratadina', kind: 'medicine', dose: '10 mg', times: ['21:00'], instructions: 'Antes de dormir' },
    { name: 'Agua', kind: 'water', dose: '1 vaso', times: ['10:00', '15:00', '18:00'], instructions: 'Mantente hidratado' },
  ],
  meals: [
    { slot: 'desayuno', time: '07:30', titles: ['Arepa con huevo y café', 'Calentado con huevo', 'Avena con frutas'] },
    { slot: 'almuerzo', time: '12:30', titles: ['Bandeja paisa ligera', 'Pollo a la plancha con arroz', 'Sancocho de gallina', 'Pescado con patacones'] },
    { slot: 'cena', time: '19:30', titles: ['Ensalada con atún', 'Sopa de verduras', 'Tostadas con aguacate'] },
  ],
};

export interface GarmentItem {
  name: string;
  type: string;
  category: string;
  color: string;
  hex: string;
  style: string;
  formality: string;
}
export const FASHION_TEMPLATE = {
  garments: [
    { name: 'Camiseta blanca', type: 'TOP', category: 'camiseta', color: 'blanco', hex: '#9aa3ad', style: 'casual', formality: 'casual' },
    { name: 'Camisa de lino', type: 'TOP', category: 'camisa', color: 'beige', hex: '#b39b78', style: 'casual', formality: 'smart_casual' },
    { name: 'Blusa floral', type: 'TOP', category: 'blusa', color: 'rosado', hex: '#c0657e', style: 'romántico', formality: 'smart_casual' },
    { name: 'Jeans azul medio', type: 'BOTTOM', category: 'jeans', color: 'azul', hex: '#3a5a8c', style: 'casual', formality: 'casual' },
    { name: 'Pantalón negro', type: 'BOTTOM', category: 'pantalon', color: 'negro', hex: '#2b2b2b', style: 'clásico', formality: 'formal' },
    { name: 'Falda midi', type: 'BOTTOM', category: 'falda', color: 'verde', hex: '#3f7a5a', style: 'elegante', formality: 'smart_casual' },
    { name: 'Vestido rojo', type: 'FULL_BODY', category: 'vestido', color: 'rojo', hex: '#b3282d', style: 'elegante', formality: 'formal' },
    { name: 'Chaqueta de cuero', type: 'OUTERWEAR', category: 'chaqueta', color: 'negro', hex: '#1f1f1f', style: 'urbano', formality: 'casual' },
    { name: 'Blazer gris', type: 'OUTERWEAR', category: 'blazer', color: 'gris', hex: '#6b6f76', style: 'clásico', formality: 'formal' },
    { name: 'Tenis blancos', type: 'FOOTWEAR', category: 'tenis', color: 'blanco', hex: '#8f98a3', style: 'casual', formality: 'casual' },
    { name: 'Botines marrones', type: 'FOOTWEAR', category: 'botines', color: 'marrón', hex: '#6b4a2f', style: 'urbano', formality: 'smart_casual' },
    { name: 'Bolso de cuero', type: 'ACCESSORY', category: 'bolso', color: 'camel', hex: '#a9743c', style: 'clásico', formality: 'smart_casual' },
  ] as GarmentItem[],
  outfits: [
    { name: 'Oficina relajada', occasion: 'trabajo', formality: 'smart_casual', pieces: [1, 4, 10, 8] },
    { name: 'Sábado de plan', occasion: 'salida', formality: 'casual', pieces: [0, 3, 9, 7] },
    { name: 'Cena elegante', occasion: 'cena', formality: 'formal', pieces: [6, 8, 10, 11] },
    { name: 'Brunch', occasion: 'brunch', formality: 'smart_casual', pieces: [2, 5, 9, 11] },
  ],
};

export const KIND_LICENSE: Record<WorldKind, string> = {
  personal: 'personal',
  sales: 'sales',
  services: 'services',
  delivery: 'delivery',
  fashion: 'fashion',
};

export const KIND_LABEL: Record<WorldKind, string> = {
  personal: 'Persona (recordatorios, rutinas, medicinas, comidas)',
  sales: 'Negocio de ventas (restaurante / panadería)',
  services: 'Negocio de servicios (barbería / clínica)',
  delivery: 'Empresa de domicilios',
  fashion: 'Armario y outfits',
};

export interface CapLimits {
  products: number;
  customers: number;
  orders: number;
}
export const CAPS: CapLimits = { products: 60, customers: 200, orders: 500 };
export const DEFAULT_COUNTS: CapLimits = { products: 14, customers: 20, orders: 30 };
