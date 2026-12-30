import { describe, expect, it } from 'vitest';
import { extractRegistration, extractVehicleType } from '../../src/lib/voiceExtract';

describe('registration number from speech', () => {
  it.each([
    ['KA 14 AB 1234 white car going to Sagar', 'KA 14 AB 1234'],
    ['vehicle number KA14AB1234, driver has no goods', 'KA 14 AB 1234'],
    ['number is KA-14-AB-1234.', 'KA 14 AB 1234'],
    ['K A one four A B one two three four, two passengers', 'KA 14 AB 1234'],
    ['KA fourteen M twelve thirty four', 'KA 14 M 1234'],
    ['KA 05 MN double seven 8 9', 'KA 05 MN 7789'],
    ['MH 12 DE 1433 is a truck', 'MH 12 DE 1433'],
    ['TN 09 4321', 'TN 09 4321'],
    ['KA 14 EA triple zero one', 'KA 14 EA 0001'],
    ['ಕೆಎ ೧೪ ಎಬಿ ೧೨೩೪ ಕಾರು', 'KA 14 AB 1234'],
    ['ಕೆ ಎ ಒಂದು ನಾಲ್ಕು ಎ ಬಿ ಒಂದು ಎರಡು ಮೂರು ನಾಲ್ಕು', 'KA 14 AB 1234'],
    ['ಗಾಡಿ ನಂಬರ್ KA 14 AB 1234 ಎಲ್ಲಾ ಸರಿ ಇದೆ', 'KA 14 AB 1234'],
    ['के ए एक चार ए बी एक दो तीन चार', 'KA 14 AB 1234'],
  ])('%s', (said, plate) => expect(extractRegistration(said)).toBe(plate));

  it.each([
    'white car, nothing found',
    'KA 14 AB 12',
    'KA 14 AB 12345',
    'the number is 1234',
    'XX 14 AB 1234',
    'KA 14 AB 1234 followed by KA 19 C 5678',
    'two bags and 5000 rupees',
    '',
  ])('leaves unknown: %s', (said) => expect(extractRegistration(said)).toBeUndefined());
});

describe('vehicle type from speech', () => {
  it('reads one clearly named type', () => {
    expect(extractVehicleType('a white car from Sagar')).toBe('Car');
    expect(extractVehicleType('goods lorry')).toBe('Truck');
    expect(extractVehicleType('ಬಿಳಿ ಕಾರು')).toBe('Car');
  });
  it('leaves it unknown when none or two are named', () => {
    expect(extractVehicleType('nothing found')).toBeUndefined();
    expect(extractVehicleType('a car and a bus')).toBeUndefined();
    expect(extractVehicleType('carrying rice')).toBeUndefined();
  });
});
