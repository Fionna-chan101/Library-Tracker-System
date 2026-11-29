-- =====================================================================
-- Library Tracker System — 06: Sample data (books, copies, rooms, events)
-- Run once on a new project. No user accounts are created here — register them in the app.
-- =====================================================================

-- 20 books (cover images from Open Library by ISBN)
insert into public.books (isbn, title, authors, publisher, published_year, category, description, page_count, shelf_location, cover_image_url)
select isbn, title, authors, publisher, published_year, category, description, page_count, shelf_location,
       'https://covers.openlibrary.org/b/isbn/' || isbn || '-M.jpg'
from (values
 ('9780132350884','Clean Code: A Handbook of Agile Software Craftsmanship','Robert C. Martin','Prentice Hall','2008','Computer Science','Principles and practices for writing readable, maintainable code.',464,'Level 1 · Shelf A1'),
 ('9780262033848','Introduction to Algorithms','Thomas H. Cormen, Charles E. Leiserson, Ronald L. Rivest, Clifford Stein','MIT Press','2009','Computer Science','Comprehensive textbook covering a broad range of algorithms in depth.',1312,'Level 1 · Shelf A1'),
 ('9780201633610','Design Patterns: Elements of Reusable Object-Oriented Software','Erich Gamma, Richard Helm, Ralph Johnson, John Vlissides','Addison-Wesley','1994','Computer Science','Catalogue of 23 classic object-oriented design patterns.',395,'Level 1 · Shelf A2'),
 ('9781593279509','Eloquent JavaScript','Marijn Haverbeke','No Starch Press','2018','Computer Science','A modern introduction to programming with JavaScript.',472,'Level 1 · Shelf A2'),
 ('9780596517748','JavaScript: The Good Parts','Douglas Crockford','O''Reilly Media','2008','Computer Science','The reliable, readable subset of the JavaScript language.',176,'Level 1 · Shelf A2'),
 ('9780135957059','The Pragmatic Programmer','David Thomas, Andrew Hunt','Addison-Wesley','2019','Computer Science','Practical advice for becoming a better software developer.',352,'Level 1 · Shelf A3'),
 ('9781449373320','Designing Data-Intensive Applications','Martin Kleppmann','O''Reilly Media','2017','Computer Science','The big ideas behind reliable, scalable and maintainable systems.',616,'Level 1 · Shelf A3'),
 ('9780134685991','Effective Java','Joshua Bloch','Addison-Wesley','2017','Computer Science','Best practices for the Java platform.',416,'Level 1 · Shelf A3'),
 ('9780465050659','The Design of Everyday Things','Don Norman','Basic Books','2013','Design','How good design makes everyday objects understandable and usable.',368,'Level 1 · Shelf B1'),
 ('9780062316097','Sapiens: A Brief History of Humankind','Yuval Noah Harari','Harper','2015','History','How Homo sapiens came to dominate the world.',464,'Level 2 · Shelf C1'),
 ('9780374533557','Thinking, Fast and Slow','Daniel Kahneman','Farrar, Straus and Giroux','2013','Psychology','The two systems that drive the way we think.',512,'Level 2 · Shelf C2'),
 ('9780735211292','Atomic Habits','James Clear','Avery','2018','Self-Development','Tiny changes that lead to remarkable results.',320,'Level 2 · Shelf C2'),
 ('9780553380163','A Brief History of Time','Stephen Hawking','Bantam','1998','Science','From the Big Bang to black holes.',212,'Level 2 · Shelf D1'),
 ('9780393609394','Astrophysics for People in a Hurry','Neil deGrasse Tyson','W. W. Norton','2017','Science','The essentials of the universe in short chapters.',224,'Level 2 · Shelf D1'),
 ('9780061120084','To Kill a Mockingbird','Harper Lee','Harper Perennial','2006','Fiction','A classic novel of justice and growing up in the American South.',336,'Level 2 · Shelf F1'),
 ('9780451524935','1984','George Orwell','Signet Classics','1950','Fiction','A dystopian novel about surveillance and control.',328,'Level 2 · Shelf F1'),
 ('9780743273565','The Great Gatsby','F. Scott Fitzgerald','Scribner','2004','Fiction','A portrait of the Jazz Age and the American dream.',180,'Level 2 · Shelf F2'),
 ('9780141439518','Pride and Prejudice','Jane Austen','Penguin Classics','2002','Fiction','A witty novel of manners, love and first impressions.',480,'Level 2 · Shelf F2'),
 ('9780547928227','The Hobbit','J. R. R. Tolkien','Houghton Mifflin Harcourt','2012','Fiction','Bilbo Baggins sets out on an unexpected journey.',300,'Level 2 · Shelf F3'),
 ('9780316769488','The Catcher in the Rye','J. D. Salinger','Little, Brown','1991','Fiction','A teenager''s days in New York City.',277,'Level 2 · Shelf F3')
) as seed(isbn, title, authors, publisher, published_year, category, description, page_count, shelf_location);

-- 1–3 physical copies per title, barcodes LIB-0001, LIB-0002, ...
insert into public.book_items (book_id, item_barcode, item_condition)
select b.id,
       'LIB-' || lpad((row_number() over (order by b.title, copy_number))::text, 4, '0'),
       case when copy_number = 1 then 'good' else 'new' end
from public.books b
cross join generate_series(1, 3) as copy_number
where copy_number <= 1 + (abs(hashtext(b.isbn)) % 3);

-- Rooms and zones with floor-map positions (percent of the map)
insert into public.facilities (facility_name, facility_type, floor_level, capacity, amenities, is_bookable, map_position_left, map_position_top, map_width, map_height) values
 ('Study Room 1','study_room',1,4,'Whiteboard, Power sockets',true,  2, 4, 18, 26),
 ('Study Room 2','study_room',1,4,'Whiteboard, Power sockets',true, 22, 4, 18, 26),
 ('Study Room 3','study_room',1,6,'Whiteboard, TV screen',true,     42, 4, 18, 26),
 ('Discussion Room A','discussion_room',1,8,'TV screen, HDMI, Whiteboard',true, 62, 4, 18, 26),
 ('Computer Lab','computer_lab',1,24,'24 PCs, Printer, Scanner',false, 82, 4, 16, 44),
 ('Quiet Zone','quiet_zone',1,40,'Individual desks, Reading lamps',false, 2, 66, 30, 30),
 ('Event Hall','event_hall',1,80,'Projector, Sound system, Stage',false, 66, 66, 32, 30),
 ('Study Room 4','study_room',2,4,'Whiteboard, Power sockets',true,   2, 4, 18, 26),
 ('Study Room 5','study_room',2,4,'Whiteboard, Power sockets',true,  22, 4, 18, 26),
 ('Discussion Room B','discussion_room',2,10,'TV screen, HDMI, Conference phone',true, 42, 4, 24, 26),
 ('Postgraduate Research Room','study_room',2,6,'Desktop PC, Whiteboard',true, 68, 4, 30, 26);

-- Sample events (times are Malaysia time: 3, 7 and 10 days from today, plus one 5 days ago)
insert into public.events (event_title, event_description, event_category, event_venue, event_start, event_end, event_capacity, event_status)
select event_title, event_description, event_category, event_venue,
       (local_start at time zone 'Asia/Kuala_Lumpur'), (local_end at time zone 'Asia/Kuala_Lumpur'), event_capacity, event_status
from (values
 ('Research Skills: Finding Scholarly Sources','Learn to search academic databases, evaluate sources and manage citations with reference tools.','workshop','Event Hall',
   public.library_today() + interval '3 days 10 hours', public.library_today() + interval '3 days 12 hours', 40, 'scheduled'),
 ('Intro to Web Development with HTML & CSS','A hands-on beginner workshop. Bring your laptop!','workshop','Computer Lab',
   public.library_today() + interval '7 days 14 hours', public.library_today() + interval '7 days 17 hours', 24, 'scheduled'),
 ('Monthly Book Club: Atomic Habits','Join fellow readers to discuss this month''s pick over tea.','book_club','Discussion Room A',
   public.library_today() + interval '10 days 17 hours', public.library_today() + interval '10 days 18 hours 30 minutes', 8, 'scheduled'),
 ('Library Orientation for New Students','Tour of the library, borrowing rules and how to use the Library Tracker portal.','orientation','Event Hall',
   public.library_today() - interval '5 days' + interval '9 hours', public.library_today() - interval '5 days' + interval '10 hours', 80, 'completed')
) as seed(event_title, event_description, event_category, event_venue, local_start, local_end, event_capacity, event_status);

-- ---------- Modules 5 & 6: room locations, a Level 3 floor, room / event IDs and speakers ----------
update public.facilities set facility_location = location_name
from (values
  ('Study Room 1','North wing, room 1'), ('Study Room 2','North wing, room 2'), ('Study Room 3','North wing, room 3'),
  ('Discussion Room A','North-east corner'), ('Computer Lab','East wing'), ('Quiet Zone','South-west corner'), ('Event Hall','South-east hall'),
  ('Study Room 4','North wing, room 4'), ('Study Room 5','North wing, room 5'), ('Discussion Room B','North wing, centre'),
  ('Postgraduate Research Room','North-east corner')
) as room_location(room_name, location_name)
where facilities.facility_name = room_location.room_name and facilities.facility_location is null;

insert into public.facilities (facility_name, facility_type, floor_level, facility_location, capacity, amenities, is_bookable,
                               map_position_left, map_position_top, map_width, map_height) values
 ('Study Room 6','study_room',3,'North wing, room 6',4,'Whiteboard, Power sockets',true,  2, 4, 18, 26),
 ('Study Room 7','study_room',3,'North wing, room 7',4,'Whiteboard, Power sockets',true, 22, 4, 18, 26),
 ('Media Room','discussion_room',3,'North-east corner',8,'Large TV, Video conferencing camera, HDMI',true, 42, 4, 26, 26),
 ('Silent Study Hall','quiet_zone',3,'South wing',60,'Individual desks, Reading lamps',false, 2, 66, 60, 30)
on conflict (facility_name) do nothing;

-- Room IDs (FAC-0001 …) for every room that doesn't have one yet, in name order
update public.facilities set facility_code = 'FAC-' || lpad(nextval('public.facility_code_number_sequence')::text, 4, '0')
where id in (select id from public.facilities where facility_code is null order by floor_level, facility_name);

update public.events set event_speaker = speaker_name
from (values
  ('Research Skills: Finding Scholarly Sources','Puan Aisyah Rahman, Research Librarian'),
  ('Intro to Web Development with HTML & CSS','Mr. Daniel Tan, Faculty of Computing'),
  ('Monthly Book Club: Atomic Habits','Library Book Club volunteers'),
  ('Library Orientation for New Students','Library Services Team')
) as event_speaker_list(title, speaker_name)
where events.event_title = event_speaker_list.title and events.event_speaker is null;

-- Event IDs (EVT-0001 …) in date order
update public.events set event_code = 'EVT-' || lpad(nextval('public.event_code_number_sequence')::text, 4, '0')
where id in (select id from public.events where event_code is null order by event_start);
