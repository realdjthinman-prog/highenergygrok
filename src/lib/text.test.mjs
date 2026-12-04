import assert from 'node:assert'
import { calmTitle, eventTitle, isJunkTitle, titleFromDescription, looksLikeAddress, cityFromAddress } from './text.js'

assert.equal(calmTitle('BASHMENT'), 'Bashment')
assert.ok(isJunkTitle('2e9ab6c4 f768 4ccd 9009 5b650ceb6646'))
assert.ok(isJunkTitle('img 1845'))
assert.ok(isJunkTitle('IMG_2838'))
assert.ok(isJunkTitle('photo 2023 07 10 20 35 58'))
assert.ok(!isJunkTitle('Higher Energy Fridays'))
assert.ok(looksLikeAddress('15331 Fenkell St'))
assert.ok(!looksLikeAddress("Brooksey's Bar & Grill"))
assert.equal(cityFromAddress('15331 Fenkell St, Detroit, MI 48227, United States'), 'Detroit')
assert.equal(cityFromAddress('7625 W Warren Ave'), '')

// Recovered from the description, never "Event at …"
assert.equal(eventTitle({ title: '2e9ab6c4 f768 4ccd 9009 5b650ceb6646', description: 'Higher Energy Fridays ignite Detroit nightlife with authentic Jamaican flavors.' }), 'Higher Energy Fridays')
assert.equal(eventTitle({ title: 'img 1845', description: 'Blending Afrobeat energy with dancehall fire, this monthly bash fuses Nigerian vibes. High Energy & Friends ignite Detroit\'s nightlife scene every first Thursday for a party.' }), 'High Energy & Friends')
assert.equal(eventTitle({ title: 'img 4933', description: 'Women in Black party at Club Caribbean celebrating style and moves with prize giveaways.' }), 'Women in Black Party')
assert.equal(eventTitle({ title: 'ad951512 e06f 4cbf 9d20 55e9148fab94', description: 'Reggae in the Park fuses Jamaican roots vibes with a competitive 6-aside football knockout in Detroit. Event starts at 2:30 PM with an after party at 876 Exclusive Lounge.' }), 'Reggae in the Park')
assert.equal(eventTitle({ title: 'img 0001', description: 'Caribbean Cultural and Carnival Organization presents a vibrant fundraising Spring Bash blending dancehall and reggae.' }), 'Spring Bash')
assert.equal(eventTitle({ title: 'img 0002', description: 'Official after party for Eastern Market After Dark, igniting Detroit\'s urban nightlife.' }), 'Eastern Market After Dark')
assert.equal(eventTitle({ title: 'img 0003', description: 'All-day all-night celebration of Jamaica Independence Day with authentic Jamaican vibes. Bashment energy featuring top sound systems.' }), 'Jamaica Independence Day')
assert.equal(eventTitle({ title: 'img 0004', description: 'Throwback to 80s and 90s dancehall classics for a 30th birthday bash dress-up and dance affair.' }), '30th Birthday Bash')
assert.equal(eventTitle({ title: 'img 0005', description: 'High Energy Sound ignites Detroit nightlife with an explosive Afro+Dancehall fusion, blending pulsating dancehall.' }), 'Afro+Dancehall')

// Fallbacks: venue name (not an address), then lineup, never "Event at"
assert.equal(eventTitle({ title: '2e9ab6c4 f768 4ccd 9009 5b650ceb6646', venue: 'The Lobby' }), 'The Lobby')
assert.equal(eventTitle({ title: 'img 1845', venue: 'X' }), 'X')
assert.equal(eventTitle({ title: 'IMG_2838' }), 'Untitled event')
assert.equal(eventTitle({ title: 'img 1', venue: '15331 Fenkell St' }), 'Untitled event')
assert.equal(eventTitle({ title: 'img 1', performers: 'DJ X, DJ Y' }), 'DJ X & DJ Y')
assert.equal(eventTitle({ title: 'Afro Plus Dancehall', venue: 'X' }), 'Afro Plus Dancehall')
assert.equal(eventTitle({ title: 'BASHMENT' }), 'Bashment')
assert.ok(!eventTitle({ title: 'img 1', venue: 'The Lobby' }).startsWith('Event at'))
console.log('text tests OK')
